import { recoverStalledJobs } from "../../packages/queue-core/index.js";
import { db } from "../../packages/database/index.js";
import { env } from "../../packages/config/index.js";
import { publish } from "../../packages/redis/index.js";
import { loop } from "../../packages/logger/index.js";

loop(recoverStalledJobs, 1000);
loop(async () => {
  const offline = await db.worker.updateManyAndReturn({
    where: {
      status: { not: "OFFLINE" },
      lastHeartbeat: { lt: new Date(Date.now() - env.WORKER_OFFLINE_MS) },
    },
    data: { status: "OFFLINE", active: 0 },
  });
  for (const w of offline)
    await publish(w.projectId, "worker.disconnected", w.id);
  await db.worker.updateMany({
    where: {
      status: { in: ["IDLE", "BUSY", "ONLINE"] },
      lastHeartbeat: {
        lt: new Date(Date.now() - env.WORKER_HEARTBEAT_INTERVAL * 2.5),
      },
    },
    data: { status: "UNHEALTHY" },
  });
}, 2000);
loop(async () => {
  await db.$executeRaw`INSERT INTO "QueueMetric" ("queueId", depth, active)
 SELECT q.id, count(*) FILTER(WHERE j.status='WAITING'), count(*) FILTER(WHERE j.status IN ('ACTIVE','CANCEL_REQUESTED')) FROM "Queue" q LEFT JOIN "Job" j ON q.id=j."queueId" AND j.status IN ('WAITING','ACTIVE','CANCEL_REQUESTED') GROUP BY q.id`;
  await db.$executeRaw`DELETE FROM "Job" WHERE id IN (SELECT j.id FROM "Job" j JOIN "Queue" q ON j."queueId"=q.id WHERE j."completedAt"<now()-q."retentionDays"*interval '1 day' LIMIT 500)`;
  await db.queueMetric.deleteMany({
    where: { createdAt: { lt: new Date(Date.now() - 30 * 86400000) } },
  });
  await db.workerHeartbeat.deleteMany({
    where: { createdAt: { lt: new Date(Date.now() - 86400000) } },
  });
  await db.session.deleteMany({
    where: { refreshExpires: { lt: new Date() } },
  });
}, 60000);
