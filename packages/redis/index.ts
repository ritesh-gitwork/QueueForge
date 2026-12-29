import { Redis } from "ioredis";
import type { Job } from "@prisma/client";
import { env } from "../config/index.js";
import { logger, redact } from "../logger/index.js";
export const redis = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: 1,
  commandTimeout: 2000,
});
redis.on("error", (e) => logger.warn(redact(e.message)));
export const publish = (projectId: string, type: string, id: string) =>
  redis.publish("qf:events", JSON.stringify({ projectId, type, id }));
export const member = (job: Pick<Job, "id" | "seq">) =>
  String(job.seq).padStart(20, "0") + ":" + job.id;
const ready = (id: string) => "qf:ready:" + id;
const age = (id: string) => "qf:age:" + id;
export const due = "qf:due";
// Rewrite all projections from one locked database snapshot.
export async function indexJob(j: Job) {
  const key = member(j);
  await redis.eval(
    `
 for i=1,3 do redis.call('ZREM',KEYS[i],ARGV[1]) end
 if ARGV[2]=='WAITING' then
 redis.call('ZADD',KEYS[1],ARGV[3],ARGV[1])
 redis.call('ZADD',KEYS[2],ARGV[4],ARGV[1])
 elseif ARGV[2]=='RETRYING' or ARGV[2]=='DELAYED' then
 redis.call('ZADD',KEYS[3],ARGV[4],ARGV[1])
 end`,
    3,
    ready(j.queueId),
    age(j.queueId),
    due,
    key,
    j.status,
    j.priority,
    +j.scheduledAt,
  );
}
export async function pop(queueId: string, agingMs: number, time: number) {
  const value = (await redis.eval(
    `
 local first=redis.call('ZRANGE',KEYS[1],0,0)[1]
 if tonumber(ARGV[1])>0 then
 first=redis.call('ZRANGEBYSCORE',KEYS[2],'-inf',ARGV[2],'LIMIT',0,1)[1] or first
 end
 if first then
 redis.call('ZREM',KEYS[1],first)
 redis.call('ZREM',KEYS[2],first)
 end
 return first`,
    2,
    ready(queueId),
    age(queueId),
    agingMs,
    time - agingMs,
  )) as string | null;
  return value?.slice(21);
}
