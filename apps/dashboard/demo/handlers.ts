import { z } from "zod";

const handlers = {
  "process-data": {
    example: { values: [12, 34, 25, 57] },
    description:
      "Calculate the minimum, maximum and mean of a list of numbers.",
    schema: z.object({
      values: z.array(z.number().min(-1e12).max(1e12)).min(1).max(500),
    }),
  },
  "long-running": {
    example: { ms: 12000 },
    description:
      "Wait for a specified duration and report progress. Try cancelling this job.",
    schema: z.object({ ms: z.int().min(200).max(60000) }),
  },
  "simulate-failure": {
    example: { failures: 1 },
    description:
      "Fail the first few attempts to test retries and exponential backoff.",
    schema: z.object({ failures: z.int().min(0).max(10) }),
  },
  "permanent-failure": {
    example: {},
    description:
      "Trigger a permanent error and send the job straight to dead letters.",
    schema: z.strictObject({}),
  },
  "cpu-task": {
    example: { iterations: 2000000 },
    description:
      "Sum square roots in a background thread without blocking the dashboard.",
    schema: z.object({ iterations: z.int().min(1).max(5000000) }),
  },
};
export type Handler = keyof typeof handlers;
export const names = Object.keys(handlers) as Handler[];
export type Input = {
  name: Handler;
  payload: unknown;
  priority: number;
  maxAttempts: number;
  delay: number;
};
export type Event =
  | { kind: "progress"; value: number }
  | { kind: "done"; result: unknown }
  | { kind: "error"; message: string; permanent: boolean };
export type Task = Pick<Input, "name" | "payload"> & { attempt: number };
export default handlers;
