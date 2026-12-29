import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import type { Job } from "@prisma/client";
import { env } from "../../packages/config/index.js";
import { db } from "../../packages/database/index.js";
import { redis, publish } from "../../packages/redis/index.js";
import { logger, loop, redact } from "../../packages/logger/index.js";
import {
  claimJob,
  report,
  renewLease,
  failJob,
  completeJob,
} from "../../packages/queue-core/index.js";
import { registry } from "./handlers.js";

const prefix = env.WORKER_ID + "-" + randomUUID();
const workers = new Map<string, string>();
const tasks = new Map<string, string>();
let stopping = false,
  claiming = false;
let cpu = process.cpuUsage(),
  last = performance.now();
async function heartbeat() {
  const usage = process.cpuUsage(cpu);
  const load =
    (usage.user + usage.system) / Math.max(1, performance.now() - last) / 10;
  cpu = process.cpuUsage();
  last = performance.now();
  const projects = await db.project.findMany({
    where: {
      queues: {
        some: {
          archived: false,
          ...(env.WORKER_QUEUES.includes("*")
            ? {}
            : { name: { in: env.WORKER_QUEUES } }),
        },
      },
    },
    select: { id: true },
  });
  for (const { id: projectId } of projects) {
    const id = prefix + "-" + projectId;
    const active = Array.from(tasks.values()).filter((w) => w === id).length;
    const metrics = {
      cpu: load,
      memory: process.memoryUsage().rss / 1048576,
      active,
    };
    const data = {
      ...metrics,
      uptime: Math.floor(process.uptime()),
      lastHeartbeat: new Date(),
      status: stopping ? "DRAINING" : active ? "BUSY" : "IDLE",
    };
    const worker = await db.worker.upsert({
      where: { id },
      create: {
        ...data,
        id,
        projectId,
        status: "ONLINE",
        hostname: hostname(),
        pid: process.pid,
        concurrency: env.WORKER_CONCURRENCY,
        queues: env.WORKER_QUEUES,
      },
      update: data,
    });
    if (worker.draining)
      await db.worker.update({ where: { id }, data: { status: "DRAINING" } });
    await db.workerHeartbeat.create({ data: { ...metrics, workerId: id } });
    workers.set(projectId, id);
    await redis.set(
      "qf:worker:" + id,
      worker.status,
      "PX",
      env.WORKER_OFFLINE_MS,
    );
    await publish(
      projectId,
      worker.status === "ONLINE" ? "worker.connected" : "worker.heartbeat",
      id,
    );
  }
}
async function execute(j: Job) {
  const controller = new AbortController();
  let lost = false;
  const renew = loop(
    async () => {
      try {
        const status = await renewLease(j.id, j.token!);
        if (!status) lost = true;
        if (status !== "ACTIVE") controller.abort();
      } catch (e) {
        lost = true;
        controller.abort();
        throw e;
      }
    },
    Math.min(500, Math.floor(env.JOB_LEASE_DURATION / 3)),
  );
  const timer = setTimeout(() => controller.abort(Error("Timeout")), j.timeout);
  try {
    await report(j, "Executing " + j.name);
    controller.signal.throwIfAborted();
    const result = await registry.run(j.name, {
      id: j.id,
      projectId: j.projectId,
      data: j.payload as Record<string, unknown>,
      signal: controller.signal,
      attempt: j.attemptsMade,
      updateProgress: (n) => report(j, "Progress " + n + "%", n),
      log: (msg, level, meta) => report(j, msg, undefined, level, meta),
    });
    controller.signal.throwIfAborted();
    if (!lost) await completeJob(j.id, j.token!, result);
  } catch (e) {
    const error = controller.signal.reason ?? e;
    if (!lost)
      await failJob(
        j.id,
        j.token!,
        error instanceof Error ? error : Error("Handler failed"),
      );
  } finally {
    clearInterval(renew);
    clearTimeout(timer);
    tasks.delete(j.id);
  }
}
let offset = 0;
async function poll() {
  if (stopping || tasks.size >= env.WORKER_CONCURRENCY) return;
  claiming = true;
  try {
    const queues = await db.queue.findMany({
      where: {
        paused: false,
        archived: false,
        ...(env.WORKER_QUEUES.includes("*")
          ? {}
          : { name: { in: env.WORKER_QUEUES } }),
      },
      select: { id: true, projectId: true },
      orderBy: { id: "asc" },
    });
    if (!queues.length) return;
    const counts = await redis
      .pipeline(queues.map((q) => ["zcard", "qf:ready:" + q.id]))
      .exec();
    for (
      let k = 0;
      k < queues.length && tasks.size < env.WORKER_CONCURRENCY;
      k++
    ) {
      const index = offset++ % queues.length;
      const q = queues[index],
        worker = workers.get(q.projectId);
      if (!worker) continue;
      let count = Number(counts?.[index][1]);
      while (!stopping && count-- > 0 && tasks.size < env.WORKER_CONCURRENCY) {
        const j = await claimJob(q.id, worker);
        if (!j) break;
        tasks.set(j.id, worker);
        void execute(j).catch((e) => logger.error(redact(String(e))));
      }
    }
  } finally {
    claiming = false;
  }
}
const beat = loop(heartbeat, env.WORKER_HEARTBEAT_INTERVAL);
const tick = loop(poll, 150);
async function stop() {
  if (stopping) return;
  stopping = true;
  clearInterval(tick);
  clearInterval(beat);
  await heartbeat();
  while (claiming || tasks.size) await sleep(100);
  await db.worker.updateMany({
    where: { id: { in: [...workers.values()] } },
    data: { status: "OFFLINE", active: 0 },
  });
  await db.$disconnect();
  redis.disconnect();
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
logger.info({ prefix }, "Worker started");
