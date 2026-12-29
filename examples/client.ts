import { QueueForge } from "../packages/sdk/src/index.js";
const apiKey = process.env.QUEUEFORGE_API_KEY;
if (!apiKey)
  throw Error("Supply QUEUEFORGE_API_KEY with jobs, queues and read scopes");
export const client = new QueueForge({
  apiKey,
  baseUrl: process.env.BASE_URL ?? "http://localhost:8090/api/v1",
});
export async function run(
  queue: string,
  name: string,
  payload: Record<string, unknown>,
) {
  if (!(await client.queues.list()).some((q) => q.name === queue))
    await client.queues.create({ name: queue });
  const job = await client.jobs.add({
    name,
    queue,
    payload,
    idempotencyKey: process.env.OPERATION_ID ?? crypto.randomUUID(),
  });
  const done = await client.jobs.wait(job.id);
  if (done.status !== "COMPLETED") throw Error(done.error ?? done.status);
  console.log(done.id, done.status);
  return done.result;
}
