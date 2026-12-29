import { setTimeout as sleep } from "node:timers/promises";
import { Worker } from "node:worker_threads";
import { createTransport } from "nodemailer";
import sharp from "sharp";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { env } from "../../packages/config/index.js";
import { db } from "../../packages/database/index.js";
import { PermanentError } from "../../packages/queue-core/index.js";
export type Context = {
  id: string;
  projectId: string;
  data: Record<string, unknown>;
  attempt: number;
  signal: AbortSignal;
  updateProgress: (n: number) => Promise<void>;
  log: (
    message: string,
    level?: "INFO" | "DEBUG" | "WARN" | "ERROR" | "FATAL",
    metadata?: Prisma.InputJsonObject,
  ) => Promise<void>;
};
type Handler = (ctx: Context) => Promise<Prisma.InputJsonValue>;
export class Registry {
  private handlers = new Map<string, Handler>();
  register(name: string, fn: Handler) {
    this.handlers.set(name, fn);
    return this;
  }
  async run(name: string, ctx: Context) {
    const handler = this.handlers.get(name);
    if (!handler) throw new PermanentError("Unknown handler " + name);
    try {
      return await handler(ctx);
    } catch (e) {
      if (e instanceof z.ZodError)
        throw new PermanentError("Invalid handler input");
      throw e;
    }
  }
}
export const registry = new Registry()
  .register("long-running", async ({ signal, updateProgress, data }) => {
    const ms = z.int().min(200).max(600000).default(10000).parse(data.ms);
    for (let n = 1; n <= 10; n++) {
      await sleep(ms / 10, undefined, { signal });
      await updateProgress(10 * n);
    }
    return { elapsed: ms };
  })
  .register("simulate-failure", async ({ data, attempt }) => {
    if (attempt <= z.int().min(0).default(1).parse(data.failures))
      throw Error("Simulated transient failure");
    return { attempt };
  })
  .register("permanent-failure", async () => {
    throw new PermanentError("Simulated permanent error");
  })
  .register("send-email", async ({ data, id }) => {
    const to = z.email().parse(data.to);
    const smtp = createTransport({
      host: env.SMTP_HOST,
      port: 1025,
      secure: false,
      connectionTimeout: 5000,
      socketTimeout: 10000,
    });
    const info = await smtp.sendMail({
      to,
      from: "demo@queueforge.local",
      subject: z.string().default("Welcome").parse(data.subject),
      text: "Your job was processed.",
      messageId: "<" + id + "@queueforge.local>",
    });
    return { messageId: info.messageId };
  })
  .register("generate-report", async ({ projectId }) => {
    const rows = await db.job.groupBy({
      by: ["status"],
      where: { projectId },
      _count: true,
    });
    return {
      csv: ["status,jobs", ...rows.map((r) => r.status + "," + r._count)].join(
        "\n",
      ),
    };
  })
  .register("resize-image", async ({ data }) => {
    const size = z.int().min(16).max(512).default(128).parse(data.size);
    const image = await sharp("apps/dashboard/public/forge.svg", {
      density: 600,
    })
      .resize(size)
      .png()
      .toBuffer();
    return { png: image.toString("base64"), size };
  })
  .register("deliver-webhook", async ({ data, id, signal }) => {
    const res = await fetch(env.WEBHOOK_URL, {
      method: "POST",
      signal,
      redirect: "error",
      headers: { "Idempotency-Key": id, "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok) throw Error("Receiver returned " + res.status);
    return { status: res.status };
  })
  .register("process-data", async ({ data }) => {
    const v = z
      .array(z.number().min(-1e12).max(1e12))
      .min(1)
      .max(10000)
      .default([2, 4, 6])
      .parse(data.values);
    return {
      count: v.length,
      min: Math.min(...v),
      max: Math.max(...v),
      mean: v.reduce((a, b) => a + b) / v.length,
    };
  })
  .register("cpu-task", async ({ signal, data }) => {
    const iterations = z
      .int()
      .min(1)
      .max(50000000)
      .default(2000000)
      .parse(data.iterations);
    return new Promise<number>((resolve, reject) => {
      const thread = new Worker(
        `const {parentPort,workerData}=require('node:worker_threads');let sum=0;for(let i=0;i<workerData;i++){sum+=Math.sqrt(i)}parentPort.postMessage(sum)`,
        { eval: true, workerData: iterations },
      );
      const stop = () => {
        void thread.terminate().then(() => reject(Error("Terminated")));
      };
      signal.addEventListener("abort", stop, { once: true });
      thread
        .once("message", resolve)
        .once("error", reject)
        .once("exit", () => signal.removeEventListener("abort", stop));
      if (signal.aborted) stop();
    });
  })
  .register("cleanup", async ({ projectId }) => {
    const { count } = await db.jobLog.deleteMany({
      where: {
        job: { projectId, tags: { has: "demo" } },
        createdAt: { lt: new Date(Date.now() - 86400000) },
      },
    });
    return { removed: count };
  });
