import { CronExpressionParser } from "cron-parser";
import type { Schedule } from "@prisma/client";
import { db, now } from "../database/index.js";
import { enqueue } from "./index.js";
import { ensure, Fault, scheduleSchema } from "../shared/index.js";
type Timing = Pick<
  Schedule,
  "start" | "end" | "intervalMs" | "cron" | "timezone" | "limit"
>;
export function nextAt(s: Timing, after: Date, count = 0) {
  if (s.limit && count >= s.limit) return null;
  let date: Date;
  try {
    new Intl.DateTimeFormat("en", { timeZone: s.timezone });
    if (s.intervalMs) {
      const steps = Math.max(
        0,
        Math.floor((+after - +s.start) / s.intervalMs) + 1,
      );
      date = new Date(+s.start + steps * s.intervalMs);
    } else
      date = CronExpressionParser.parse(s.cron!, {
        currentDate: new Date(Math.max(+s.start - 1, +after)),
        tz: s.timezone,
      })
        .next()
        .toDate();
  } catch {
    throw new Fault(400, "Invalid cron expression or timezone");
  }
  return s.end && date > s.end ? null : date;
}
export function preview(s: Timing, next: Date | null, count = 0) {
  const result: Date[] = [];
  while (next && result.length < 5) {
    result.push(next);
    next = nextAt(s, next, ++count);
  }
  return result;
}
export async function scheduleData(
  projectId: string,
  input: unknown,
  count = 0,
) {
  const { queue, start, ...data } = scheduleSchema.parse(input);
  ensure(
    !!data.cron !== !!data.intervalMs,
    "Choose a cron or an interval",
    400,
  );
  const q = await db.queue.findFirstOrThrow({
    where: { projectId, name: queue, archived: false },
  });
  const current = await now(db);
  const spec = {
    ...data,
    start: start ?? new Date(+current + (data.intervalMs ?? 0)),
    cron: data.cron ?? null,
    intervalMs: data.intervalMs ?? null,
    end: data.end ?? null,
    limit: data.limit ?? null,
    queueId: q.id,
  };
  const next = nextAt(spec, new Date(+spec.start - 1), count);
  ensure(next, "No occurrences in this range", 400);
  return { ...spec, next };
}
export async function scheduleTick() {
  return db.$transaction(async (t) => {
    const [s] = await t.$queryRaw<
      Schedule[]
    >`SELECT s.* FROM "Schedule" s JOIN "Queue" q ON s."queueId"=q.id WHERE NOT s.paused AND NOT s.deleted AND NOT q.archived AND s.next<=clock_timestamp() ORDER BY s.next LIMIT 1 FOR UPDATE OF s SKIP LOCKED`;
    if (!s) return false;
    const queue = await t.queue.findUniqueOrThrow({ where: { id: s.queueId } });
    const time = await now(t);
    let { next, executions } = s;
    let remaining = s.policy === "catch-up" ? s.catchUp : 1;
    while (next && next <= time && remaining > 0) {
      --remaining;
      if (s.policy !== "skip" || +time - +next < 1000) {
        const job = await enqueue(t, queue.projectId, {
          queue: queue.name,
          name: s.name,
          payload: s.payload,
          metadata: { schedule: s.id, due: next.toISOString() },
        });
        await t.scheduleOccurrence.create({
          data: { scheduleId: s.id, due: next, jobId: job.id },
        });
        executions++;
      }
      next = nextAt(s, remaining ? next : time, executions);
    }
    await t.schedule.update({
      where: { id: s.id },
      data: { next, executions },
    });
    return true;
  });
}
