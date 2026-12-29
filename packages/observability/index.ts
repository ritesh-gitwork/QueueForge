import { db } from "../database/index.js";
import { Prisma } from "@prisma/client";
import { Registry, Gauge, collectDefaultMetrics } from "prom-client";

const registry = new Registry();
collectDefaultMetrics({ register: registry });
const metrics = {
  jobs_enqueued_total: "Retained submissions",
  jobs_completed_total: "Retained completions",
  jobs_failed_total: "Retained failed attempts",
  jobs_retried_total: "Retained retries scheduled",
  jobs_dead_total: "Retained dead letters",
  job_duration_seconds: "Mean final duration",
  job_wait_seconds: "Mean time to first claim",
  queue_depth: "Ready jobs",
  workers_online: "Workers online",
  worker_active_jobs: "Leased jobs",
  scheduler_lag_seconds: "Oldest overdue promotion",
};
type Metric = keyof typeof metrics;
const gauges = Object.entries(metrics).map(
  ([name, help]) =>
    [
      name,
      new Gauge({ name: "queueforge_" + name, help, registers: [registry] }),
    ] as const,
);
export async function prometheus() {
  const [row] = await db.$queryRaw<Record<Metric, number>[]>`
 SELECT count(*)::int jobs_enqueued_total,
 count(*) FILTER(WHERE status='COMPLETED')::int jobs_completed_total,
 (SELECT count(*)::int FROM "JobAttempt" WHERE status='FAILED') jobs_failed_total,
 (SELECT count(*)::int FROM "JobStateTransition" WHERE status='RETRYING') jobs_retried_total,
 count(*) FILTER(WHERE status='DEAD')::int jobs_dead_total,
 avg(duration)::float/1000 job_duration_seconds,
 (SELECT avg(extract(epoch from a."startedAt"-j."createdAt"))::float FROM "JobAttempt" a JOIN "Job" j ON a."jobId"=j.id WHERE number=1) job_wait_seconds,
 count(*) FILTER(WHERE status='WAITING')::int queue_depth,
 (SELECT count(*)::int FROM "Worker" WHERE status NOT IN ('OFFLINE','UNHEALTHY')) workers_online,
 count(*) FILTER(WHERE status IN ('ACTIVE','CANCEL_REQUESTED'))::int worker_active_jobs,
 greatest(0,extract(epoch from now()-min("scheduledAt") FILTER(WHERE status IN ('RETRYING','DELAYED'))))::float scheduler_lag_seconds FROM "Job"`;
  for (const [name, gauge] of gauges) gauge.set(row[name as Metric] ?? 0);
  return registry.metrics();
}
export async function analytics(
  projectId: string,
  from: Date,
  to: Date,
  queueId?: string,
) {
  const interval = Math.max(1, Math.ceil((+to - +from) / 30000));
  const filter = Prisma.sql`j."projectId"=${projectId} AND j."createdAt" BETWEEN ${from} AND ${to} ${queueId ? Prisma.sql`AND j."queueId"=${queueId}` : Prisma.empty}`;
  const [summary, series, workers, queues, history, lag, utilizationHistory] =
    await Promise.all([
      db.$queryRaw`SELECT count(*)::int total,
 count(*) FILTER(WHERE j.status='COMPLETED')::int completed,count(*) FILTER(WHERE j.status='DEAD')::int dead,
 count(*) FILTER(WHERE j.status IN ('ACTIVE','CANCEL_REQUESTED'))::int active,count(*) FILTER(WHERE j.status='WAITING')::int waiting,
 count(*) FILTER(WHERE j."attemptsMade">1)::int retried,sum(j."attemptsMade")::int attempts,
 avg(j.duration)::float duration, avg(extract(epoch from a."startedAt"-j."createdAt")*1000)::float wait,
 avg(extract(epoch from j."completedAt"-j."createdAt")*1000)::float "endToEnd",
 percentile_cont(array[0.5,0.95,0.99]) within group(order by j.duration) latency
 FROM "Job" j LEFT JOIN "JobAttempt" a ON a."jobId"=j.id AND a.number=1 WHERE ${filter}` as Promise<
        {
          total: number;
          completed: number;
          dead: number;
          waiting: number;
          retried: number;
        }[]
      >,
      db.$queryRaw`SELECT floor(extract(epoch from (a."endedAt"-${from}::timestamp))/${interval})::int bucket,
 count(*) FILTER(WHERE a.status='COMPLETED')::int completed,count(*) FILTER(WHERE a.status='FAILED')::int failed,avg(a.duration)::float latency FROM "JobAttempt" a JOIN "Job" j ON a."jobId"=j.id WHERE j."projectId"=${projectId} AND a."endedAt" BETWEEN ${from} AND ${to} ${queueId ? Prisma.sql`AND j."queueId"=${queueId}` : Prisma.empty} GROUP BY bucket ORDER BY bucket` as Promise<
        { bucket: number; completed: number; failed: number; latency: number }[]
      >,
      db.worker.findMany({
        where: { projectId, status: { notIn: ["OFFLINE", "UNHEALTHY"] } },
        select: { active: true, concurrency: true },
      }),
      db.$queryRaw`SELECT j."queueId", j.status, count(*)::int count,avg(j.duration)::float duration,avg(extract(epoch from a."startedAt"-j."createdAt")*1000)::float wait FROM "Job" j LEFT JOIN "JobAttempt" a ON a."jobId"=j.id AND a.number=1 WHERE ${filter} GROUP BY j."queueId", j.status`,
      db.$queryRaw`SELECT m."createdAt",sum(m.depth)::int depth,sum(m.active)::int active FROM "QueueMetric" m JOIN "Queue" q ON q.id=m."queueId" WHERE q."projectId"=${projectId} AND m."createdAt" BETWEEN ${from} AND ${to} ${queueId ? Prisma.sql`AND q.id=${queueId}` : Prisma.empty} GROUP BY m."createdAt" ORDER BY m."createdAt" DESC LIMIT 120` as Promise<
        unknown[]
      >,
      db.$queryRaw<
        { lag: number }[]
      >`SELECT greatest(0,extract(epoch from now()-min("scheduledAt")))::float lag FROM "Job" WHERE "projectId"=${projectId} AND status IN ('DELAYED','RETRYING') ${queueId ? Prisma.sql`AND "queueId"=${queueId}` : Prisma.empty}`,
      db.$queryRaw`SELECT date_trunc('minute',h."createdAt") AS "createdAt",
    round(100.0*sum(h.active)/nullif(sum(w.concurrency),0),2)::float AS utilization
    FROM "WorkerHeartbeat" h JOIN "Worker" w ON w.id=h."workerId"
    WHERE w."projectId"=${projectId} AND h."createdAt" BETWEEN ${from} AND ${to}
    GROUP BY 1 ORDER BY 1 DESC LIMIT 120` as Promise<unknown[]>,
    ]);
  const points = Array.from(
    { length: Math.ceil((+to - +from) / (interval * 1000)) },
    (_, bucket) => ({
      time: +from + bucket * interval * 1000,
      completed: 0,
      failed: 0,
      latency: null,
      ...series.find((s) => s.bucket === bucket),
    }),
  );
  const seconds = (+to - +from) / 1000;
  const { total, completed, dead, retried } = summary[0];
  const processed = series.reduce((n, r) => n + r.completed + r.failed, 0);
  return {
    ...summary[0],
    points,
    queues,
    history: history.reverse(),
    utilizationHistory: utilizationHistory.reverse(),
    online: workers.length,
    utilization:
      workers.reduce((n, w) => n + w.active, 0) /
      (workers.reduce((n, w) => n + w.concurrency, 0) || 1),
    perSecond: processed / seconds,
    perMinute: (processed * 60) / seconds,
    successRate: completed / (completed + dead || 1),
    failureRate: dead / (completed + dead || 1),
    deadRate: dead / (total || 1),
    retryRate: retried / (total || 1),
    schedulerLag: lag[0].lag,
  };
}
