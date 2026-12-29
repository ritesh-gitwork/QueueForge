import console from "node:console";
const { fetch, AbortSignal } = globalThis;
import { execFileSync } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const base = "http://localhost:8090/api/v1";
const headers = { "Content-Type": "application/json" };
const name = "chaos-" + randomUUID();
const compose = (...args) =>
  execFileSync("docker", ["compose", ...args], { stdio: "inherit" });
async function request(path, body) {
  const r = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  if (!r.ok) throw Error(path + " " + r.status);
  if (path === "/auth/register")
    headers.Cookie = r.headers
      .getSetCookie()
      .map((s) => s.split(";")[0])
      .join("; ");
  return (await r.json()).data;
}
async function until(test) {
  const timeout = Date.now() + 100000;
  while (Date.now() < timeout) {
    try {
      if (await test()) return;
    } catch {
      /* service restarting */
    }
    await wait(600);
  }
  throw Error("Timed out: " + test);
}
await until(() => request("/ready"));
await request("/auth/register", {
  email: name + "@example.com",
  password: randomUUID(),
});
headers["X-Project-Id"] = (await request("/projects", { name })).id;
const queue = await request("/queues", { name });
await request("/queues/" + queue.id + "/pause", {});
const job = await request("/jobs", {
  queue: name,
  name: "process-data",
  payload: { values: [8, 12] },
});
compose("restart", "scheduler");
compose("restart", "redis");
await until(() => request("/ready"));
// Delete only the new test queue's projection to model an index loss.
compose(
  "exec",
  "-T",
  "redis",
  "redis-cli",
  "DEL",
  "qf:ready:" + queue.id,
  "qf:age:" + queue.id,
);
compose("stop", "postgres");
try {
  await assert.rejects(() => request("/ready"));
} finally {
  compose("start", "postgres");
}
await until(() => request("/ready"));
await request("/queues/" + queue.id + "/resume", {});
await until(
  async () => (await request("/jobs/" + job.id)).status === "COMPLETED",
);
const result = await request("/jobs/" + job.id);
assert.equal(result.result.mean, 10);
assert.equal(result.attemptsMade, 1);
console.log("Recovered accepted job", job.id);
