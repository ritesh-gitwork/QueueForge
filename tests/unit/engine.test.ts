import { test, expect, vi } from "vitest";
import {
  retryDelay,
  transitions,
  jobSchema,
} from "../../packages/shared/index.js";
import { nextAt, preview } from "../../packages/queue-core/schedules.js";
import { member } from "../../packages/redis/index.js";
import { QueueForge, QueueForgeError } from "../../packages/sdk/src/index.js";

test("FIFO ordering above the safe integer boundary", () => {
  expect(
    member({ id: "z", seq: 2n ** 54n }) <
      member({ id: "a", seq: 2n ** 54n + 1n }),
  ).toBe(true);
});
test("retry strategies, jitter and cap", () => {
  const config = { delay: 1000, maxDelay: 10000 };
  for (const [type, value] of Object.entries({
    fixed: 1000,
    linear: 4000,
    exponential: 8000,
    jitter: 4000,
  })) {
    expect(retryDelay({ ...config, type }, 4, () => 0)).toBe(value);
  }
  expect(retryDelay({ ...config, type: "jitter" }, 100, () => 1)).toBe(10000);
});
test("terminal states and cancellation fence", () => {
  expect(transitions.CANCEL_REQUESTED).toEqual(["CANCELLED"]);
  expect(transitions.COMPLETED).toEqual([]);
  expect(transitions.ACTIVE).not.toContain("WAITING");
});
test("reject ambiguous dates, bad priorities and oversized payloads", () => {
  for (const extra of [
    { priority: 0 },
    { priority: 6 },
    { delay: 1, scheduledAt: new Date().toISOString() },
    { payload: { x: "a".repeat(66000) } },
  ])
    expect(
      jobSchema.safeParse({ name: "test", queue: "q", ...extra }).success,
    ).toBe(false);
});
test("New York daily schedule follows DST", () => {
  const s = {
    cron: "0 9 * * *",
    timezone: "America/New_York",
    start: new Date("2025-03-08"),
    intervalMs: null,
    end: null,
    limit: null,
  };
  const dates = preview(s, nextAt(s, s.start));
  expect(dates).toHaveLength(5);
  expect(dates.slice(0, 2).map((x) => x.getUTCHours())).toEqual([14, 13]);
  expect(() => nextAt({ ...s, cron: "bogus" }, s.start)).toThrow();
});
test("SDK never retries unkeyed submissions", async () => {
  const mock = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(
      Response.json({ error: "Unavailable" }, { status: 503 }),
    );
  try {
    const client = new QueueForge({
      apiKey: "dummy",
      baseUrl: "http://localhost",
    });
    await expect(
      client.jobs.add({ name: "job", queue: "q", payload: {} }),
    ).rejects.toBeInstanceOf(QueueForgeError);
    expect(mock).toHaveBeenCalledTimes(1);
  } finally {
    mock.mockRestore();
  }
});
