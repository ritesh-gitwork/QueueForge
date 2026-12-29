import { z } from "zod";
import type { Status } from "@prisma/client";
export class Fault extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function ensure(
  value: unknown,
  message = "Not found",
  status = 404,
): asserts value {
  if (!value) throw new Fault(status, message);
}
export const name = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/);
export const json = z
  .record(z.string().max(200), z.json())
  .refine((x) => JSON.stringify(x).length <= 65536, "Maximum 64K characters");
export const date = z.iso
  .datetime({ offset: true })
  .transform((s) => new Date(s));
const ms = z.int().min(0).max(2_000_000_000);
export const backoff = z.object({
  type: z.enum(["fixed", "linear", "exponential", "jitter"]),
  delay: ms,
  maxDelay: ms.default(60000),
});
const defaults = {
  priority: z.int().min(1).max(5).optional(),
  timeout: ms.min(50).max(86400000).optional(),
  maxAttempts: z.int().min(1).max(100).optional(),
  backoff: backoff.optional(),
};
export const queueSchema = z.strictObject({
  name,
  ...defaults,
  concurrency: z.int().min(1).max(1000).optional(),
  rate: z.int().min(0).max(100000).optional(),
  retentionDays: z.int().min(1).max(3650).optional(),
  agingMs: ms.optional(),
  archived: z.boolean().optional(),
});
export const jobSchema = z
  .strictObject({
    queue: name,
    name,
    payload: json.default({}),
    ...defaults,
    delay: ms.optional(),
    scheduledAt: date.optional(),
    idempotencyKey: z.string().min(1).max(200).optional(),
    tags: z.array(z.string().max(64)).max(32).default([]),
    metadata: json.default({}),
  })
  .refine(
    (x) => x.delay === undefined || !x.scheduledAt,
    "Use delay or scheduledAt",
  );
export const timing = z.object({
  cron: z.string().max(120).optional(),
  intervalMs: ms.min(1000).optional(),
  timezone: z.string().max(80).default("UTC"),
  start: date.optional(),
  end: date.optional(),
  limit: z.int().positive().optional(),
  policy: z.enum(["skip", "once", "catch-up"]).default("once"),
  catchUp: z.int().min(1).max(50).default(5),
});
export const scheduleSchema = timing.extend({
  name,
  queue: name,
  payload: json.default({}),
});
export const transitions: Record<Status, Status[]> = {
  WAITING: ["ACTIVE", "CANCELLED", "DELAYED"],
  DELAYED: ["WAITING", "CANCELLED"],
  RETRYING: ["WAITING", "CANCELLED", "DELAYED"],
  ACTIVE: ["COMPLETED", "FAILED", "CANCEL_REQUESTED"],
  FAILED: ["RETRYING", "DEAD"],
  CANCEL_REQUESTED: ["CANCELLED"],
  CANCELLED: [],
  DEAD: [],
  COMPLETED: [],
};
export function retryDelay(
  config: unknown,
  attempt: number,
  random = Math.random,
) {
  const { type, delay, maxDelay } = backoff.parse(config);
  const base = Math.min(
    maxDelay,
    delay *
      (type === "fixed" ? 1 : type === "linear" ? attempt : 2 ** (attempt - 1)),
  );
  return type === "jitter" ? Math.floor(base * (0.5 + random() / 2)) : base;
}
