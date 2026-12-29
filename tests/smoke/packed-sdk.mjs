import console from "node:console";
import { setTimeout as sleep } from "node:timers/promises";
const { fetch } = globalThis;
import { QueueForge } from "@queueforge/sdk";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const baseUrl = "http://localhost:8090/api/v1";
const headers = { "Content-Type": "application/json" };
async function post(path, body) {
  const r = await fetch(baseUrl + path, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  assert.equal(r.status, 201);
  if (path === "/auth/register")
    headers.Cookie = r.headers
      .getSetCookie()
      .map((s) => s.split(";")[0])
      .join("; ");
  return (await r.json()).data;
}
await post("/auth/register", {
  email: randomUUID() + "@example.com",
  password: randomUUID(),
});
headers["X-Project-Id"] = (
  await post("/projects", { name: "Packed SDK verification" })
).id;
const { id, apiKey } = await post("/api-keys", {
  name: "Isolated local smoke test",
  scopes: ["read", "jobs", "queues", "schedules"],
});
try {
  const sdk = new QueueForge({ baseUrl, apiKey, timeout: 20000 });
  const { name: queue } = await sdk.queues.create({ name: "calculation" });
  const jobs = [1, 2, 3].map((i) => ({
    queue,
    name: "process-data",
    payload: { values: [i, 2 * i, 3 * i] },
    idempotencyKey: "measure-" + i,
  }));
  const [a, b] = await Promise.all([
    sdk.jobs.bulk(jobs),
    sdk.jobs.bulk([...jobs].reverse()),
  ]);
  assert.deepEqual(
    a.map((j) => j.id),
    b.map((j) => j.id).reverse(),
  );
  const completed = await Promise.all(
    a.map((j) => sdk.jobs.wait(j.id, { timeout: 45000 })),
  );
  assert.deepEqual(
    completed.map((j) => j.result.mean),
    [2, 4, 6],
  );
  assert(
    completed.every((j) => j.status === "COMPLETED" && j.attemptsMade === 1),
  );
  console.log(
    "3 distinct jobs, one attempt each, means",
    completed.map((j) => j.result.mean),
  );
  const schedule = await sdk.schedules.create({
    queue,
    name: "process-data",
    payload: { values: [2, 6] },
    intervalMs: 1500,
    limit: 2,
  });
  async function get(path) {
    const r = await fetch(baseUrl + path, {
      headers,
      signal: globalThis.AbortSignal.timeout(10000),
    });
    assert.equal(r.status, 200);
    return (await r.json()).data;
  }
  const deadline = Date.now() + 45000;
  while (true) {
    const details = await get("/schedules/" + schedule.id);
    if (
      details.occurrences.length === 2 &&
      details.occurrences.every((o) => o.job?.status === "COMPLETED")
    ) {
      assert.equal(details.next, null);
      assert.equal(details.executions, 2);
      assert.equal(new Set(details.occurrences.map((o) => o.jobId)).size, 2);
      break;
    }
    assert(
      Date.now() < deadline,
      "Timed out waiting for two scheduled completions",
    );
    await sleep(500);
  }
  const metrics = await get("/analytics/overview");
  assert.equal(metrics.total, 5);
  assert.equal(metrics.completed, 5);
  assert.equal(metrics.successRate, 1);
  assert.equal(
    metrics.points.reduce((n, r) => n + r.completed, 0),
    5,
  );
  console.log(
    "Two recurring completions verified. Analytics show five completions in total.",
  );
} finally {
  const r = await fetch(baseUrl + "/api-keys/" + id, {
    method: "DELETE",
    headers,
    body: "{}",
  });
  assert.equal(r.status, 200);
  console.log("Temporary project key revoked");
}
