import type { Job, Prisma, Queue, Status } from "@prisma/client";
import { db, now, type Tx } from "../database/index.js";
import { env } from "../config/index.js";
import {
  ensure,
  Fault,
  jobSchema,
  queueSchema,
  retryDelay,
  transitions,
} from "../shared/index.js";
import { redact } from "../logger/index.js";
import { due, indexJob, pop, publish, redis } from "../redis/index.js";
import { randomUUID } from "node:crypto";

export const running: Status[] = ["ACTIVE", "CANCEL_REQUESTED"];
export const pending: Status[] = ["WAITING", "DELAYED", "RETRYING"];
export const createQueue = (projectId: string, input: unknown) =>
  db.queue.create({ data: { projectId, ...queueSchema.parse(input) } });
export const pauseQueue = (projectId: string, id: string, paused = true) =>
  db.queue.update({ where: { id, projectId }, data: { paused } });
export const resumeQueue = (projectId: string, id: string) =>
  pauseQueue(projectId, id, false);
export const getJob = (projectId: string, id: string) =>
  db.job.findUniqueOrThrow({
    where: { id, projectId },
    include: { queue: true, dead: true },
  });
export async function getQueueStats(projectId: string, queueId: string) {
  const rows = await db.job.groupBy({
    by: ["status"],
    where: { projectId, queueId },
    _count: true,
  });
  return Object.fromEntries(rows.map((x) => [x.status, x._count]));
}
async function record(
  t: Tx,
  j: Job,
  reason: string,
  actor?: string,
  type = "job." + j.status.toLowerCase(),
) {
  await t.jobStateTransition.create({
    data: { jobId: j.id, status: j.status, reason, actor },
  });
  await t.outboxEvent.create({
    data: { jobId: j.id, projectId: j.projectId, type },
  });
  return j;
}
export async function lockJob(t: Tx, id: string, projectId?: string) {
  const [j] = await t.$queryRaw<
    Job[]
  >`SELECT * FROM "Job" WHERE id=${id} FOR UPDATE`;
  ensure(j && (!projectId || projectId === j.projectId));
  return j;
}
async function transition(
  t: Tx,
  j: Job,
  status: Status,
  reason: string,
  data: Prisma.JobUncheckedUpdateInput = {},
  actor?: string,
) {
  ensure(
    transitions[j.status].includes(status),
    "Cannot move " + j.status + " to " + status,
    409,
  );
  const updated = await t.job.update({
    where: { id: j.id, version: j.version, status: j.status },
    data: { ...data, status, version: { increment: 1 } },
  });
  return record(t, updated, reason, actor);
}
type Submission = ReturnType<typeof jobSchema.parse>;

async function lockSubmissionKeys(
  t: Tx,
  projectId: string,
  jobs: Submission[],
) {
  const keys = jobs.flatMap((j) =>
    j.idempotencyKey ? [projectId + ":" + j.idempotencyKey] : [],
  );
  if (!keys.length) return;
  // Sort the actual advisory lock IDs, including in the event of a hash
  // collision. Keep insertion order independent of lock order for FIFO.
  await t.$queryRaw`SELECT pg_advisory_xact_lock(lock_id)::text
    FROM (
      SELECT DISTINCT hashtext(label) AS lock_id
      FROM unnest(${keys}::text[]) AS keys(label)
      ORDER BY lock_id
    ) ordered`;
}
export async function enqueue(
  t: Tx,
  projectId: string,
  input: unknown,
  replayOf?: string,
) {
  const job = jobSchema.parse(input);
  await lockSubmissionKeys(t, projectId, [job]);
  return insertJob(t, projectId, job, replayOf);
}
async function insertJob(
  t: Tx,
  projectId: string,
  { queue, scheduledAt, delay, ...data }: Submission,
  replayOf?: string,
) {
  if (data.idempotencyKey) {
    const found = await t.job.findUnique({
      where: {
        projectId_idempotencyKey: {
          projectId,
          idempotencyKey: data.idempotencyKey,
        },
      },
    });
    if (found) return found;
  }
  const q = await t.queue.findUnique({
    where: { projectId_name: { projectId, name: queue } },
  });
  ensure(q && !q.archived, "Queue unavailable");
  const time = await now(t);
  const when = scheduledAt ?? new Date(+time + (delay ?? 0));
  const j = await t.job.create({
    data: {
      ...data,
      projectId,
      queueId: q.id,
      scheduledAt: when,
      status: when > time ? "DELAYED" : "WAITING",
      priority: data.priority ?? q.priority,
      timeout: data.timeout ?? q.timeout,
      maxAttempts: data.maxAttempts ?? q.maxAttempts,
      backoff: data.backoff ?? q.backoff!,
      replayOf,
    },
  });
  return record(
    t,
    j,
    replayOf ? "Replay of " + replayOf : "Submitted",
    undefined,
    "job.created",
  );
}
export const addJob = (projectId: string, input: unknown) =>
  db.$transaction((t) => enqueue(t, projectId, input));
export const addBulkJobs = (projectId: string, inputs: unknown[]) =>
  db.$transaction(async (t) => {
    ensure(
      inputs.length > 0 && inputs.length <= 100,
      "Batch must contain 1–100 jobs",
      400,
    );
    const batch = inputs.map((input) => jobSchema.parse(input));
    await lockSubmissionKeys(t, projectId, batch);
    const results: Job[] = [];
    for (const job of batch) results.push(await insertJob(t, projectId, job));
    return results;
  });
export async function replayJob(
  projectId: string,
  id: string,
  key: string,
  payload?: unknown,
) {
  const j = await getJob(projectId, id);
  ensure(j.status === "DEAD", "Only dead letters can be replayed", 409);
  return db.$transaction((t) =>
    enqueue(
      t,
      projectId,
      {
        queue: j.queue.name,
        name: j.name,
        payload: payload ?? j.payload,
        metadata: j.metadata,
        tags: j.tags,
        priority: j.priority,
        timeout: j.timeout,
        maxAttempts: j.maxAttempts,
        backoff: j.backoff,
        idempotencyKey: key,
      },
      id,
    ),
  );
}
export const retryJob = replayJob;
export const cancelJob = (
  projectId: string,
  id: string,
  actor: string,
  reason = "User requested cancellation",
) =>
  db.$transaction(async (t) => {
    const j = await lockJob(t, id, projectId);
    if (j.status === "CANCEL_REQUESTED" || j.status === "CANCELLED") return j;
    const active = j.status === "ACTIVE";
    return transition(
      t,
      j,
      active ? "CANCEL_REQUESTED" : "CANCELLED",
      redact(reason),
      active ? {} : { completedAt: await now(t) },
      actor,
    );
  });
export const reviseJob = (
  projectId: string,
  id: string,
  change: { priority?: number; scheduledAt?: Date },
) =>
  db.$transaction(async (t) => {
    const j = await lockJob(t, id, projectId);
    ensure(pending.includes(j.status), "Job already claimed", 409);
    const when = change.scheduledAt;
    const status = when
      ? when > (await now(t))
        ? "DELAYED"
        : "WAITING"
      : j.status;
    if (status !== j.status)
      return transition(t, j, status, "Rescheduled", change);
    return record(
      t,
      await t.job.update({
        where: { id },
        data: { ...change, version: { increment: 1 } },
      }),
      "Updated",
    );
  });

// Project the latest state, even on redelivery of a very old event.
export async function dispatch() {
  return db.$transaction(async (t) => {
    const events = await t.$queryRaw<
      { id: number; jobId: string; projectId: string; type: string }[]
    >`SELECT * FROM "OutboxEvent" ORDER BY id LIMIT 64 FOR UPDATE SKIP LOCKED`;
    if (!events.length) return 0;
    const ids = events.map((e) => e.jobId);
    const rows = await t.$queryRaw<
      Job[]
    >`SELECT * FROM "Job" WHERE id=ANY(${ids}::text[]) ORDER BY id FOR NO KEY UPDATE SKIP LOCKED`;
    // Never wait on a second job while holding the first. A busy job may
    // already be waiting on another transaction in the claim path.
    const locked = new Set(rows.map((j) => j.id));
    const ready = events.filter((e) => locked.has(e.jobId));
    const skipped = events.filter((e) => !locked.has(e.jobId)).map((e) => e.id);
    if (skipped.length) {
      // Retention may have removed the job. Keep every event whose job is
      // still visible under MVCC, even if the lock was skipped above.
      await t.$executeRaw`DELETE FROM "OutboxEvent" e WHERE e.id=ANY(${skipped}::int[])
        AND NOT EXISTS (SELECT FROM "Job" j WHERE j.id=e."jobId")`;
    }
    await Promise.all(rows.map(indexJob));
    await Promise.all(ready.map((e) => publish(e.projectId, e.type, e.jobId)));
    await t.outboxEvent.deleteMany({
      where: { id: { in: ready.map((e) => e.id) } },
    });
    return ready.length;
  });
}
export async function reconcile(after = 0n) {
  return db.$transaction(async (t) => {
    const rows = await t.$queryRaw<
      Job[]
    >`SELECT * FROM "Job" WHERE seq>${after} AND status IN ('WAITING','DELAYED','RETRYING') ORDER BY seq LIMIT 200 FOR UPDATE SKIP LOCKED`;
    await Promise.all(rows.map(indexJob));
    return rows.length === 200 ? rows[199].seq : 0n;
  });
}
export async function promoteDelayedJobs() {
  const time = await now(db);
  const keys = await redis.zrangebyscore(due, "-inf", +time, "LIMIT", 0, 64);
  for (const key of keys)
    await db.$transaction(async (t) => {
      const [j] = await t.$queryRaw<
        Job[]
      >`SELECT * FROM "Job" WHERE id=${key.slice(21)} FOR UPDATE`;
      if (!j || !["DELAYED", "RETRYING"].includes(j.status))
        await redis.zrem(due, key);
      else if (j.scheduledAt <= time) await transition(t, j, "WAITING", "Due");
      else await indexJob(j);
    });
}
async function permit(t: Tx, q: Queue, time: Date) {
  if (
    (await t.job.count({
      where: { queueId: q.id, status: { in: running } },
    })) >= q.concurrency
  )
    return false;
  if (q.rate) {
    const tokens = q.refill
      ? Math.min(q.rate, q.tokens + ((+time - +q.refill) * q.rate) / 1000)
      : q.rate;
    if (tokens < 1) return false;
    await t.queue.update({
      where: { id: q.id },
      data: { refill: time, tokens: tokens - 1 },
    });
  }
  return true;
}
export const claimJob = (queueId: string, workerId: string) =>
  db.$transaction(async (t) => {
    const [q] = await t.$queryRaw<
      Queue[]
    >`SELECT * FROM "Queue" WHERE id=${queueId} AND NOT paused AND NOT archived FOR NO KEY UPDATE`;
    if (!q) return;
    const worker = await t.worker.findFirst({
      where: {
        id: workerId,
        projectId: q.projectId,
        draining: false,
        status: { notIn: ["OFFLINE", "UNHEALTHY"] },
      },
    });
    if (
      !worker ||
      !(worker.queues.includes("*") || worker.queues.includes(q.name))
    )
      return;
    const time = await now(t);
    if (!(await permit(t, q, time))) return;
    const id = await pop(q.id, q.agingMs, +time);
    if (!id) return;
    const [j] = await t.$queryRaw<
      Job[]
    >`SELECT * FROM "Job" WHERE id=${id} AND "queueId"=${queueId} AND status='WAITING' AND "scheduledAt"<=clock_timestamp() FOR UPDATE`;
    if (!j) return;
    const token = randomUUID();
    const startedAt = await now(t);
    const active = await transition(t, j, "ACTIVE", "Claimed", {
      workerId,
      startedAt,
      token,
      attemptsMade: { increment: 1 },
      progress: 0,
      error: null,
      leaseUntil: new Date(+startedAt + env.JOB_LEASE_DURATION),
    });
    await t.jobAttempt.create({
      data: {
        id: token,
        jobId: id,
        workerId,
        startedAt,
        status: "ACTIVE",
        number: active.attemptsMade,
      },
    });
    return active;
  });
export async function renewLease(id: string, token: string) {
  const [row] = await db.$queryRaw<
    { status: Status }[]
  >`UPDATE "Job" SET "leaseUntil"=clock_timestamp()+${env.JOB_LEASE_DURATION}*interval '1 millisecond' WHERE id=${id} AND token=${token} AND status IN ('ACTIVE','CANCEL_REQUESTED') AND "leaseUntil">clock_timestamp() RETURNING status`;
  return row?.status;
}
export async function report(
  j: Job,
  message: string,
  progress?: number,
  level = "INFO",
  metadata: Prisma.InputJsonObject = {},
) {
  await db.$transaction(async (t) => {
    const current = await lockJob(t, j.id);
    ensure(
      current.token === j.token &&
        current.leaseUntil &&
        current.leaseUntil > (await now(t)) &&
        current.status === "ACTIVE",
      "Lease lost or cancelled",
      409,
    );
    if (progress !== undefined)
      await t.job.update({ where: { id: j.id }, data: { progress } });
    await t.jobLog.create({
      data: {
        jobId: j.id,
        workerId: j.workerId,
        message: redact(message),
        level,
        metadata: JSON.parse(redactMetadata(metadata)),
      },
    });
  });
  await publish(
    j.projectId,
    progress === undefined ? "log.created" : "job.progress",
    j.id,
  ).catch(() => {});
}
function redactMetadata(data: Prisma.InputJsonObject) {
  return JSON.stringify(data, (k, v) =>
    /password|secret|token|key|authorization/i.test(k)
      ? "[redacted]"
      : typeof v === "string"
        ? redact(v)
        : v,
  );
}
export class PermanentError extends Error {}
async function finish(
  t: Tx,
  j: Job,
  token: string,
  result: Prisma.InputJsonValue,
  error?: Error,
  expired = false,
) {
  const time = await now(t);
  ensure(
    j.token === token && j.leaseUntil && j.leaseUntil <= time === expired,
    "Stale attempt",
    409,
  );
  const duration = Math.min(2147483647, +time - +j.startedAt!);
  const cancelled = j.status === "CANCEL_REQUESTED";
  const status = cancelled ? "CANCELLED" : error ? "FAILED" : "COMPLETED";
  const message = cancelled
    ? expired
      ? "Lease expired during cancellation"
      : "Worker confirmed cancellation"
    : error
      ? redact(error.message)
      : "Completed";
  const failure = status === "FAILED";
  const stalls = j.stalls + Number(expired);
  const updated = await transition(t, j, status, message, {
    duration,
    token: null,
    leaseUntil: null,
    completedAt: failure ? null : time,
    stalls,
    error: failure ? message : null,
    ...(status === "COMPLETED" ? { result, progress: 100 } : {}),
  });
  await t.jobAttempt.update({
    where: { id: token },
    data: { endedAt: time, status, duration, error: updated.error },
  });
  await t.worker.update({
    where: { id: j.workerId! },
    data: {
      processed: { increment: 1 },
      failed: { increment: Number(failure) },
      totalMs: { increment: duration },
    },
  });
  await t.jobLog.create({
    data: {
      jobId: j.id,
      workerId: j.workerId,
      level: failure ? "ERROR" : "INFO",
      message,
      metadata: { attempt: j.attemptsMade, duration },
    },
  });
  if (!failure) return updated;
  if (
    error instanceof PermanentError ||
    j.attemptsMade >= j.maxAttempts ||
    stalls > env.MAX_STALLS
  ) {
    const reason =
      error instanceof PermanentError
        ? "Permanent error"
        : stalls > env.MAX_STALLS
          ? "Stall limit reached"
          : "Attempts exhausted";
    await t.deadLetter.create({
      data: { jobId: j.id, reason, stack: error?.stack && redact(error.stack) },
    });
    return transition(t, updated, "DEAD", reason, { completedAt: time });
  }
  const delay = retryDelay(j.backoff, j.attemptsMade);
  return transition(t, updated, "RETRYING", "Retry in " + delay + " ms", {
    scheduledAt: new Date(+time + delay),
  });
}
export const completeJob = (
  id: string,
  token: string,
  result: Prisma.InputJsonValue,
) =>
  db.$transaction(async (t) => finish(t, await lockJob(t, id), token, result));
export const failJob = (id: string, token: string, error: Error) =>
  db.$transaction(async (t) =>
    finish(t, await lockJob(t, id), token, {}, error),
  );
export async function recoverStalledJobs() {
  const rows = await db.job.findMany({
    where: { status: { in: running }, leaseUntil: { lte: await now(db) } },
    take: 50,
    select: { id: true, token: true },
  });
  for (const row of rows)
    await db.$transaction(async (t) => {
      const j = await lockJob(t, row.id);
      if (
        j.token === row.token &&
        j.leaseUntil &&
        j.leaseUntil <= (await now(t))
      )
        await finish(
          t,
          j,
          row.token!,
          {},
          new Error("Worker lease expired"),
          true,
        );
    });
}
export { Fault };
