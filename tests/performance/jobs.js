import http from "k6/http";
import { check, fail, sleep } from "k6";
import { Counter, Trend } from "k6/metrics";
import exec from "k6/execution";
const base = __ENV.BASE_URL || "http://localhost:8090/api/v1";
const count = Number(__ENV.JOBS || 1000);
const accepted = new Counter("accepted_jobs");
const latency = new Trend("enqueue_ms", true);
export const options = {
  scenarios: {
    jobs: {
      executor: "shared-iterations",
      iterations: count,
      vus: Number(__ENV.VUS || 10),
      maxDuration: "90m",
    },
  },
  thresholds: { accepted_jobs: ["count==" + count], checks: ["rate==1"] },
  summaryTrendStats: ["avg", "p(50)", "p(95)", "p(99)", "max"],
};
export function setup() {
  const run = __ENV.RUN_NAME || "load-" + Date.now();
  const post = (path, data, headers = {}) => {
    const r = http.post(base + path, JSON.stringify(data), {
      headers: { "Content-Type": "application/json", ...headers },
    });
    if (r.status !== 201) fail(path + " returned " + r.status);
    return r.json("data");
  };
  post("/auth/register", {
    email: run + "@example.invalid",
    password: run + Math.random().toString(36),
  });
  const project = post("/projects", { name: run });
  const headers = { "X-Project-Id": project.id };
  post("/queues", { name: run, concurrency: 100 }, headers);
  const key = post(
    "/api-keys",
    { name: run, scopes: ["read", "jobs"] },
    headers,
  );
  console.log("Project", project.id);
  return { key: key.apiKey, run, start: Date.now() };
}
export default function ({ key, run }) {
  const i = exec.scenario.iterationInTest;
  const mode = __ENV.MODE;
  const body = {
    queue: run,
    name:
      mode === "retry"
        ? "simulate-failure"
        : mode === "crash"
          ? "long-running"
          : "process-data",
    priority: mode === "priority" ? (i % 5) + 1 : 3,
    delay: mode === "delayed" ? 3000 : 0,
    payload: mode === "crash" ? { ms: 3000 } : {},
  };
  const r = http.post(base + "/jobs", JSON.stringify(body), {
    headers: {
      Authorization: "Bearer " + key,
      "Idempotency-Key": run + "-" + i,
      "Content-Type": "application/json",
    },
  });
  latency.add(r.timings.duration);
  if (check(r, { accepted: (r) => r.status === 201 && !!r.json("data.id") }))
    accepted.add(1);
  if (count > 2000) sleep(Number(__ENV.VUS || 10) / 40);
}
