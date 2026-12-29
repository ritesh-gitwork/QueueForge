import { afterAll, beforeAll, describe, test, expect } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { db } from "../../packages/database/index.js";
import { redis } from "../../packages/redis/index.js";
import * as engine from "../../packages/queue-core/index.js";
import {
  scheduleData,
  scheduleTick,
} from "../../packages/queue-core/schedules.js";
import { QueueForge } from "../../packages/sdk/src/index.js";
import app from "../../apps/api/app.js";

const server = app.listen(0, "127.0.0.1");
const agent = request.agent(server);
const name = "test-" + randomUUID(),
  workerId = randomUUID();
let projectId: string, queueId: string, sdk: QueueForge;
const processes = new Set<ChildProcess>();
function start(service: string, leaseMs = 5000) {
  const child = spawn(
    process.execPath,
    ["--import", "tsx", "apps/" + service + "/index.ts"],
    {
      env: {
        ...process.env,
        WORKER_QUEUES: name,
        WORKER_HEARTBEAT_INTERVAL: "500",
        JOB_LEASE_DURATION: String(leaseMs),
      },
      stdio: "inherit",
    },
  );
  processes.add(child);
  child.once("exit", () => processes.delete(child));
  return child;
}
async function until<T>(check: () => Promise<T>, ms = 12000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const result = await check();
    if (result) return result;
    await sleep(100);
  }
  throw Error("Timed out waiting for " + check);
}
// Isolate process startup from job deadlines. Cold tsx imports can take
// longer than an attempt when other containers are starting on the host.
async function startWorker(leaseMs = 5000) {
  const child = start("worker", leaseMs);
  const worker = await until(async () => {
    if (!processes.has(child)) throw Error("Worker exited during startup");
    return db.worker.findFirst({
      where: { projectId, pid: child.pid, samples: { some: {} } },
    });
  }, 30000);
  return { child, worker };
}
async function terminate(child: ChildProcess) {
  if (!processes.has(child)) return;
  const exited = once(child, "exit");
  child.kill("SIGKILL");
  await exited;
}
beforeAll(async () => {
  if (!server.listening) await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error();
  const account = { email: name + "@example.com", password: randomUUID() };
  await agent.post("/api/v1/auth/register").send(account).expect(201);
  await agent.post("/api/v1/auth/logout").send({}).expect(200);
  await agent.post("/api/v1/auth/login").send(account).expect(200);
  await agent.post("/api/v1/auth/refresh").send({}).expect(200);
  projectId = (await agent.post("/api/v1/projects").send({ name }).expect(201))
    .body.data.id;
  const apiKey = (
    await agent
      .post("/api/v1/api-keys")
      .set("X-Project-Id", projectId)
      .send({ name, scopes: ["read", "jobs", "queues", "schedules"] })
      .expect(201)
  ).body.data.apiKey;
  sdk = new QueueForge({
    baseUrl: "http://127.0.0.1:" + addr.port + "/api/v1",
    apiKey,
  });
  queueId = (await sdk.queues.create({ name, concurrency: 2 })).id;
  await db.worker.create({
    data: {
      projectId,
      id: workerId,
      hostname: "test",
      pid: process.pid,
      status: "IDLE",
      concurrency: 2,
      queues: [name],
      lastHeartbeat: new Date(),
      cpu: 0,
      memory: 0,
      uptime: 0,
    },
  });
}, 15000);
afterAll(async () => {
  await Promise.all([...processes].map(terminate));
  server.close();
  await db.$disconnect();
  redis.disconnect();
});
test("cross-project authorization, scopes and key revocation", async () => {
  const other = await db.project.create({ data: { name: "other" } });
  await agent.get("/api/v1/jobs").set("X-Project-Id", other.id).expect(403);
  await request(server).get("/api/v1/queues").expect(401);
  const { id, apiKey } = (
    await agent
      .post("/api/v1/api-keys")
      .set("X-Project-Id", projectId)
      .send({ name, scopes: ["read"] })
  ).body.data;
  await request(server)
    .post("/api/v1/jobs")
    .set("Authorization", "Bearer " + apiKey)
    .send({})
    .expect(403);
  await agent
    .delete("/api/v1/api-keys/" + id)
    .set("X-Project-Id", projectId)
    .send({})
    .expect(200);
  await request(server)
    .get("/api/v1/jobs")
    .set("Authorization", "Bearer " + apiKey)
    .expect(401);
});
test("idempotency, duplicate outbox events, FIFO, atomic claims, limits and fencing", async () => {
  const submit = () =>
    sdk.jobs.add({
      queue: name,
      name: "process-data",
      payload: {},
      priority: 5,
      idempotencyKey: "once",
    });
  const [a, b] = await Promise.all([submit(), submit()]);
  expect(a.id).toBe(b.id);
  const [first, second] = await sdk.jobs.bulk(
    [1, 1].map(() => ({
      queue: name,
      name: "process-data",
      payload: {},
      priority: 1 as const,
    })),
  );
  await db.outboxEvent.create({
    data: { projectId, jobId: a.id, type: "job.created" },
  });
  while (await engine.dispatch()) continue;
  const claim = () => engine.claimJob(queueId, workerId);
  const j = await claim();
  expect(j?.id).toBe(first.id);
  const results = (await Promise.all([claim(), claim(), claim()])).filter(
    Boolean,
  );
  expect(results.map((x) => x?.id)).toEqual([second.id]);
  await db.job.update({
    where: { id: j!.id },
    data: { leaseUntil: new Date(0) },
  });
  await expect(engine.completeJob(j!.id, j!.token!, {})).rejects.toThrow(
    "Stale",
  );
  await engine.recoverStalledJobs();
  await engine.completeJob(second.id, results[0]!.token!, {});
  await sdk.jobs.cancel(j!.id);
  await redis.del("qf:ready:" + queueId, "qf:age:" + queueId);
  let cursor = 0n;
  do {
    cursor = await engine.reconcile(cursor);
  } while (cursor);
  expect((await claim())?.id).toBe(a.id);
  await sdk.jobs.cancel(a.id);
  const active = await engine.getJob(projectId, a.id);
  await engine.completeJob(a.id, active.token!, {});
  expect((await sdk.jobs.get(a.id)).status).toBe("CANCELLED");
});
test("overlapping bulk submissions acquire the same locks in a stable order", async () => {
  const jobs = Array.from({ length: 8 }, (_, i) => ({
    queue: name,
    name: "process-data",
    payload: { i },
    idempotencyKey: "bulk-" + i,
  }));
  const [forward, reverse] = await Promise.all([
    sdk.jobs.bulk(jobs),
    sdk.jobs.bulk([...jobs].reverse()),
  ]);
  const ids = forward.map((j) => j.id);
  expect(new Set(ids).size).toBe(jobs.length);
  expect(reverse.map((j) => j.id)).toEqual([...ids].reverse());
  expect(forward.map((j) => j.payload.i)).toEqual(jobs.map((j) => j.payload.i));
  expect(
    await db.job.count({
      where: { projectId, idempotencyKey: { startsWith: "bulk-" } },
    }),
  ).toBe(jobs.length);
  for (const id of ids) await sdk.jobs.cancel(id);
});
test("outbox skips locked jobs without losing their events", async () => {
  while (await engine.dispatch()) continue;
  const [busy, free] = await sdk.jobs.bulk(
    [1, 2].map(() => ({ queue: name, name: "process-data", payload: {} })),
  );
  const remaining = (jobId: string) =>
    db.outboxEvent.count({ where: { jobId } });
  await db.$transaction(async (t) => {
    await engine.lockJob(t, busy.id);
    expect(await engine.dispatch()).toBe(1);
    expect(await remaining(busy.id)).toBe(1);
    expect(await remaining(free.id)).toBe(0);
  });
  expect(await engine.dispatch()).toBe(1);
  expect(await remaining(busy.id)).toBe(0);
  await sdk.jobs.cancel(busy.id);
  await sdk.jobs.cancel(free.id);
});
test("two schedulers produce one occurrence per due instant", async () => {
  const data = await scheduleData(projectId, {
    name: "process-data",
    queue: name,
    intervalMs: 1000,
    start: new Date(Date.now() - 3000).toISOString(),
    limit: 1,
  });
  const s = await db.schedule.create({ data });
  await Promise.all([scheduleTick(), scheduleTick()]);
  expect(
    await db.scheduleOccurrence.count({ where: { scheduleId: s.id } }),
  ).toBe(1);
});
describe("live services", () => {
  beforeAll(() => {
    start("scheduler");
    start("recovery");
  });
  describe("crash and recovery", () => {
    let victim: Awaited<ReturnType<typeof startWorker>>;
    let replacement: ChildProcess | undefined;
    beforeAll(async () => {
      victim = await startWorker(1500);
    }, 35000);
    afterAll(async () => {
      if (victim) await terminate(victim.child);
      if (replacement) await terminate(replacement);
    });
    test("kill a real worker, recover, renew the replacement lease, reject stale result", async () => {
      const j = await sdk.jobs.add({
        queue: name,
        name: "long-running",
        payload: { ms: 6200 },
        backoff: { type: "fixed", delay: 100 },
      });
      const old = await until(async () =>
        db.job.findFirst({ where: { id: j.id, status: "ACTIVE" } }),
      );
      expect(
        await db.workerHeartbeat.count({ where: { workerId: old.workerId! } }),
      ).toBeGreaterThan(0);
      expect(old.workerId).toBe(victim.worker.id);
      await terminate(victim.child);
      const restarted = await startWorker();
      replacement = restarted.child;
      // The replacement must run longer than a full lease, and demonstrably renew it.
      const renewed = await until(async () => {
        const current = await engine.getJob(projectId, j.id);
        return current.attemptsMade === 2 &&
          current.leaseUntil &&
          current.startedAt &&
          +current.leaseUntil - +current.startedAt > 5200
          ? current
          : undefined;
      });
      expect(renewed.workerId).toBe(restarted.worker.id);
      expect(renewed.token).not.toBe(old.token);
      const result = await sdk.jobs.wait(j.id, { timeout: 18000 });
      expect(result.status).toBe("COMPLETED");
      expect(result.attemptsMade).toBe(2);
      await expect(engine.completeJob(j.id, old.token!, {})).rejects.toThrow(
        "Stale",
      );
    }, 65000);
  });
  describe("healthy workers", () => {
    beforeAll(async () => {
      await startWorker();
    }, 35000);
    test("delay, retry, dead letter, replay, timeout and cooperative cancellation", async () => {
      const j = await sdk.jobs.add({
        name: "simulate-failure",
        queue: name,
        delay: 750,
        payload: { failures: 1 },
        maxAttempts: 1,
      });
      const dead = await sdk.jobs.wait(j.id, { timeout: 10000 });
      expect(dead.status).toBe("DEAD");
      const stored = await engine.getJob(projectId, j.id);
      expect(stored.startedAt! >= stored.scheduledAt).toBe(true);
      expect(stored.dead).toBeTruthy();
      const replay = await sdk.jobs.replay(j.id, { failures: 0 });
      expect((await sdk.jobs.wait(replay.id)).status).toBe("COMPLETED");
      const [slow, cancel] = await sdk.jobs.bulk(
        [100, 30000].map((timeout) => ({
          timeout,
          maxAttempts: 1,
          queue: name,
          name: "long-running",
          payload: { ms: 5000 },
        })),
      );
      await until(
        async () => (await sdk.jobs.get(cancel.id)).status === "ACTIVE",
      );
      await sdk.jobs.cancel(cancel.id);
      expect((await sdk.jobs.wait(cancel.id)).status).toBe("CANCELLED");
      expect((await sdk.jobs.wait(slow.id)).status).toBe("DEAD");
    });
    test("two independent workers share six slots and preserve project isolation", async () => {
      await startWorker();
      await sdk.queues.update(queueId, { concurrency: 6 });
      const batch = await sdk.jobs.bulk(
        Array.from({ length: 6 }, () => ({
          queue: name,
          name: "long-running",
          payload: { ms: 1800 },
        })),
      );
      const ids = batch.map((j) => j.id);
      await until(
        async () =>
          new Set(
            (
              await db.job.findMany({
                where: { id: { in: ids }, status: "ACTIVE" },
              })
            ).map((j) => j.workerId),
          ).size === 2,
      );
      const results = await Promise.all(
        ids.map((id) => sdk.jobs.wait(id, { timeout: 12000 })),
      );
      expect(
        results.every((j) => j.status === "COMPLETED" && j.attemptsMade === 1),
      ).toBe(true);
      const project = (
        await agent.post("/api/v1/projects").send({ name: "Second" })
      ).body.data;
      await agent
        .get("/api/v1/jobs/" + ids[0])
        .set("X-Project-Id", project.id)
        .expect(404);
      const logs = await agent
        .get("/api/v1/jobs/" + ids[0] + "/logs")
        .set("X-Project-Id", project.id)
        .expect(200);
      expect(logs.body.data).toEqual([]);
    }, 55000);
    test("project rate bucket, pause, reschedule and priority edits", async () => {
      await sdk.queues.pause(queueId);
      const item = await sdk.jobs.add({
        queue: name,
        name: "process-data",
        payload: { token: "user-field", values: [4, 6] },
      });
      expect((await sdk.jobs.get(item.id)).payload.token).toBe("user-field");
      await engine.reviseJob(projectId, item.id, {
        scheduledAt: new Date(Date.now() + 60000),
      });
      await engine.reviseJob(projectId, item.id, { priority: 1 });
      expect((await sdk.jobs.get(item.id)).status).toBe("DELAYED");
      await engine.reviseJob(projectId, item.id, { scheduledAt: new Date(0) });
      const other = await sdk.jobs.add({
        queue: name,
        name: "process-data",
        payload: {},
      });
      await sdk.queues.update(queueId, { rate: 1 });
      await sleep(300);
      expect((await sdk.jobs.get(item.id)).status).toBe("WAITING");
      await sdk.queues.resume(queueId);
      await Promise.all(
        [item, other].map((j) => sdk.jobs.wait(j.id, { timeout: 8000 })),
      );
      const a = await engine.getJob(projectId, item.id),
        b = await engine.getJob(projectId, other.id);
      expect(+b.startedAt! - +a.startedAt!).toBeGreaterThanOrEqual(940);
    });
  });
});
