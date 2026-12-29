import "dotenv/config";
import { z } from "zod";
const num = (d: number, min = 1) =>
  z.coerce.number().int().min(min).max(2147483647).default(d);
export const env = z
  .object({
    DATABASE_URL: z.url(),
    REDIS_URL: z.url(),
    ORIGIN: z.url().default("http://localhost:5173"),
    PORT: num(4000),
    REALTIME_PORT: num(4001),
    SECURE_COOKIES: z.stringbool().default(false),
    WORKER_CONCURRENCY: num(5).refine((n) => n <= 256),
    WORKER_ID: z.string().default("worker"),
    WORKER_QUEUES: z
      .string()
      .default("*")
      .transform((s) => s.split(",").map((x) => x.trim())),
    WORKER_HEARTBEAT_INTERVAL: num(5000, 200),
    WORKER_OFFLINE_MS: num(20000),
    JOB_LEASE_DURATION: num(30000, 1000),
    MAX_STALLS: num(3, 0),
    SMTP_HOST: z.string().default("127.0.0.1"),
    WEBHOOK_URL: z.url().default("http://127.0.0.1:4002/events"),
  })
  .parse(process.env);
