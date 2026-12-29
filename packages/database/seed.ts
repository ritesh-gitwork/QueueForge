import { db } from "./index.js";
import { addBulkJobs } from "../queue-core/index.js";
import { redis } from "../redis/index.js";
import { hash } from "bcryptjs";
import { randomBytes } from "node:crypto";
const email = process.env.SEED_EMAIL ?? "demo@queueforge.local";
let user = await db.user.findUnique({ where: { email } });
if (!user) {
  const password = randomBytes(18).toString("base64url");
  user = await db.user.create({
    data: { email, password: await hash(password, 12) },
  });
  console.log("Local demo login (shown once)", email, password);
}
let project = await db.project.findFirst({
  where: {
    name: "Forge Studio",
    members: { some: { userId: user.id, role: "OWNER" } },
  },
});
if (!project)
  project = await db.project.create({
    data: {
      name: "Forge Studio",
      members: { create: { userId: user.id, role: "OWNER" } },
    },
  });
const queues = ["default", "emails", "reports", "webhooks", "images"];
for (const name of queues)
  await db.queue.upsert({
    where: { projectId_name: { projectId: project.id, name } },
    create: { projectId: project.id, name },
    update: {},
  });
const jobs = [
  "process-data",
  "send-email",
  "generate-report",
  "deliver-webhook",
  "resize-image",
  "long-running",
  "simulate-failure",
  "permanent-failure",
  "cpu-task",
  "cleanup",
];
await addBulkJobs(
  project.id,
  jobs.map((name, i) => ({
    name,
    queue: queues[i] ?? "default",
    payload: name === "send-email" ? { to: "demo@example.com" } : {},
    tags: ["demo"],
    idempotencyKey: "seed-" + i,
  })),
);
await db.$disconnect();
redis.disconnect();
