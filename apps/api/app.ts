import express, {
  type Request,
  type Response,
  type ErrorRequestHandler,
} from "express";
import cors from "cors";
import helmet from "helmet";
import cookies from "cookie-parser";
import { rateLimit } from "express-rate-limit";
import swagger from "swagger-ui-express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { Prisma, Status } from "@prisma/client";
import { env } from "../../packages/config/index.js";
import { db } from "../../packages/database/index.js";
import { logger, redact } from "../../packages/logger/index.js";
import { redis, publish } from "../../packages/redis/index.js";
import * as engine from "../../packages/queue-core/index.js";
import {
  scheduleData,
  preview,
  nextAt,
} from "../../packages/queue-core/schedules.js";
import { analytics, prometheus } from "../../packages/observability/index.js";
import {
  date,
  ensure,
  Fault,
  queueSchema,
} from "../../packages/shared/index.js";
import {
  authenticate,
  issue,
  logout,
  userSession,
  secret,
  digest,
  keySelect,
  scopes,
  type Scope,
} from "./auth.js";

const app = express(),
  api = express.Router();
export default app;
app.set(
  "json replacer",
  function (this: Record<string, unknown>, key: string, v: unknown) {
    if (key === "token" && "leaseUntil" in this && "queueId" in this)
      return undefined;
    return typeof v === "bigint" ? String(v) : v;
  },
);
app.use(
  helmet(),
  cors({ origin: env.ORIGIN, credentials: true }),
  cookies(),
  (req, res, next) => {
    res.set("X-Request-Id", randomUUID()).set("Cache-Control", "no-store");
    if (
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      req.get("Origin") &&
      req.get("Origin") !== env.ORIGIN
    )
      return next(new Fault(403, "Invalid origin"));
    if (
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      req.cookies.session &&
      !req.is("application/json")
    )
      return next(new Fault(403, "JSON required"));
    next();
  },
  express.json({ limit: "1mb" }),
);
app.use("/api/v1", api);
const limit = (max: number) =>
  rateLimit({
    windowMs: 60000,
    limit: max,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many requests" },
  });
api.use(limit(3000));
api.use(["/auth/register", "/auth/login"], limit(40));
const demoJob = {
  queue: "default",
  name: "process-data",
  payload: { values: [1, 2, 3] },
};
const account = {
  email: "developer@example.com",
  password: "replace-this-local-example",
};
const examples: Record<string, unknown> = {
  "post /auth/login": account,
  "post /auth/register": account,
  "post /projects": { name: "Sandbox" },
  "post /queues": { name: "default" },
  "patch /queues/:id": { rate: 10 },
  "post /jobs": demoJob,
  "post /jobs/bulk": { jobs: [demoJob] },
  "post /jobs/:id/cancel": { reason: "Superseded" },
  "patch /jobs/:id/priority": { priority: 1 },
  "patch /jobs/:id/reschedule": { scheduledAt: "2030-01-01T00:00:00Z" },
  "post /api-keys": { name: "Local app", scopes: ["read", "jobs"] },
  "post /schedules": { ...demoJob, cron: "0 9 * * *", timezone: "UTC" },
  "post /schedules/preview": { ...demoJob, intervalMs: 60000 },
  "post /team": { email: "member@example.com", role: "VIEWER" },
  "post /dead-letters/replay-bulk": {
    ids: ["00000000-0000-4000-8000-000000000000"],
  },
};
const paths: Record<string, Record<string, unknown>> = {};
export const spec = {
  openapi: "3.0.3",
  info: { title: "QueueForge", version: "1.0.0" },
  servers: [{ url: "/api/v1" }],
  components: {
    securitySchemes: {
      apiKey: { type: "http", scheme: "bearer" },
      session: { type: "apiKey", in: "cookie", name: "session" },
    },
  },
  paths,
};
type Context = {
  req: Request;
  res: Response;
  projectId: string;
  id: string;
  actor: string;
  role: string;
};
type Method = "get" | "post" | "patch" | "delete";
function route(
  method: Method,
  path: string,
  scope: Scope | "public" | "user",
  fn: (ctx: Context) => Promise<unknown>,
) {
  const docPath = path.replace(":id", "{id}");
  const scoped = scope !== "public" && scope !== "user";
  const created =
    method === "post" &&
    [
      "/jobs",
      "/jobs/bulk",
      "/queues",
      "/schedules",
      "/api-keys",
      "/projects",
      "/auth/register",
    ].includes(path);
  const code = created ? 201 : 200;
  paths[docPath] ??= {};
  paths[docPath][method] = {
    tags: [path.split("/")[1]],
    summary: method.toUpperCase() + " " + path,
    description: "Access: " + scope,
    security:
      scope === "public"
        ? []
        : scope === "user"
          ? [{ session: [] }]
          : [{ session: [] }, { apiKey: [] }],
    parameters: [
      ...(method === "get" && ["/jobs", "/dead-letters"].includes(path)
        ? [
            "q",
            "status",
            "priority",
            "worker",
            "queue",
            "from",
            "to",
            "sort",
            "direction",
            "limit",
            "cursor",
          ].map((name) => ({ name, in: "query", schema: { type: "string" } }))
        : []),
      ...(path.includes(":id")
        ? [
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: "string" },
            },
          ]
        : []),
      ...(scoped
        ? [
            {
              name: "X-Project-Id",
              in: "header",
              description: "Required with session",
              schema: { type: "string" },
            },
          ]
        : []),
      ...(method === "post" && path.startsWith("/jobs")
        ? [
            {
              name: "Idempotency-Key",
              in: "header",
              schema: { type: "string" },
            },
          ]
        : []),
    ],
    ...(["post", "patch"].includes(method)
      ? {
          requestBody: {
            content: {
              "application/json": {
                schema: { type: "object" },
                example: examples[method + " " + path] ?? {},
              },
            },
          },
        }
      : {}),
    responses: {
      [code]: { description: "JSON data" },
      default: { description: "JSON error" },
    },
  };
  api[method](path, async (req, res) => {
    const id = String(req.params.id ?? "");
    const ctx = scoped
      ? await authenticate(
          req.cookies.session,
          req.get("Authorization")?.replace(/^Bearer /i, ""),
          req.get("X-Project-Id"),
          scope,
        )
      : {
          projectId: "",
          actor:
            scope === "user"
              ? (await userSession(req.cookies.session)).userId
              : "",
          role: "",
        };
    const result = await fn({ ...ctx, req, res, id });
    if (scoped && method !== "get") {
      await db.auditLog.create({
        data: {
          projectId: ctx.projectId,
          actor: ctx.actor,
          action: method.toUpperCase() + " " + req.path,
        },
      });
      const type = path.startsWith("/queues")
        ? "queue." +
          (path.endsWith("/pause")
            ? "paused"
            : path.endsWith("/resume")
              ? "resumed"
              : "updated")
        : "project.updated";
      void publish(ctx.projectId, type, id).catch(() => {});
    }
    if (!res.headersSent) res.status(code).json({ data: result });
  });
}
route("get", "/health", "public", async () => ({ status: "ok" }));
route("get", "/ready", "public", async () => {
  try {
    await Promise.all([redis.ping(), db.$queryRaw`SELECT 1`]);
  } catch {
    throw new Fault(503, "Storage unavailable");
  }
  return { postgres: "online", redis: "online" };
});
route("get", "/metrics", "admin", async ({ res, projectId }) => {
  const stats = await analytics(
    projectId,
    new Date(Date.now() - 86400000),
    new Date(),
  );
  const values = {
    jobs_enqueued_total: stats.total,
    jobs_completed_total: stats.completed,
    jobs_dead_total: stats.dead,
    queue_depth: stats.waiting,
    workers_online: stats.online,
    scheduler_lag_seconds: stats.schedulerLag,
  };
  res.type("text/plain").send(
    Object.entries(values)
      .map(
        ([name, value]) =>
          "# TYPE queueforge_" +
          name +
          " gauge\nqueueforge_" +
          name +
          " " +
          value +
          "\n",
      )
      .join(""),
  );
});
// Only bind the internal scrape listener inside the Compose network.
export const scrape = express().get("/metrics", async (_, res) => {
  res.type("text/plain").send(await prometheus());
});
for (const mode of ["register", "login", "refresh"] as const)
  route("post", "/auth/" + mode, "public", ({ req, res }) =>
    issue(req, res, mode),
  );
route("post", "/auth/logout", "public", ({ req, res }) => logout(req, res));
route("get", "/auth/me", "user", async ({ req }) => {
  const { user, id } = await userSession(req.cookies.session);
  return { ...user, sessionId: id };
});
route("get", "/auth/sessions", "user", ({ actor }) =>
  db.session.findMany({
    where: { userId: actor },
    select: { id: true, createdAt: true, refreshExpires: true },
  }),
);
route("delete", "/auth/sessions/:id", "user", ({ id, actor }) =>
  db.session.delete({ where: { id, userId: actor }, select: { id: true } }),
);
const projectSchema = z.strictObject({
  name: z.string().trim().min(1).max(64),
  environment: z.enum(["Development", "Staging", "Production"]).optional(),
});
route("post", "/projects", "user", ({ req, actor }) =>
  db.project.create({
    data: {
      ...projectSchema.parse(req.body),
      members: { create: { userId: actor, role: "OWNER" } },
    },
  }),
);
route("get", "/projects", "user", ({ actor }) =>
  db.project.findMany({
    where: { members: { some: { userId: actor } } },
    include: { members: { where: { userId: actor } } },
  }),
);
route("get", "/projects/:id", "read", async ({ projectId, id }) => {
  ensure(projectId === id);
  return db.project.findUniqueOrThrow({ where: { id } });
});
route("patch", "/projects/:id", "admin", async ({ req, projectId, id }) => {
  ensure(projectId === id);
  return db.project.update({
    where: { id },
    data: projectSchema.partial().parse(req.body),
  });
});
route("get", "/team", "read", ({ projectId, role }) => {
  ensure(role !== "KEY", "User required", 403);
  return db.projectMember.findMany({
    where: { projectId },
    include: { user: { select: { email: true } } },
  });
});
route("post", "/team", "owner", async ({ req, projectId, actor }) => {
  const { email, role } = z
    .object({
      email: z.email().toLowerCase(),
      role: z.enum(["ADMIN", "DEVELOPER", "VIEWER"]),
    })
    .parse(req.body);
  const { id: userId } = await db.user.findUniqueOrThrow({ where: { email } });
  ensure(actor !== userId, "Cannot change owner", 409);
  return db.projectMember.upsert({
    where: { projectId_userId: { projectId, userId } },
    create: { projectId, userId, role },
    update: { role },
  });
});
route("delete", "/team/:id", "owner", async ({ projectId, id, actor }) => {
  ensure(actor !== id, "Cannot remove owner", 409);
  return db.projectMember.delete({
    where: { projectId_userId: { projectId, userId: id } },
  });
});
route("get", "/audit", "admin", ({ projectId, req }) =>
  db.auditLog.findMany({
    where: {
      projectId,
      id: { lt: z.coerce.number().int().optional().parse(req.query.cursor) },
    },
    orderBy: { id: "desc" },
    take: 100,
  }),
);
route("get", "/api-keys", "developer", ({ projectId }) =>
  db.apiKey.findMany({ where: { projectId }, select: keySelect }),
);
route("post", "/api-keys", "developer", async ({ projectId, req }) => {
  const data = z
    .object({
      name: z.string().min(1).max(80),
      scopes: z.array(z.enum(scopes)).min(1),
      expires: date
        .refine((d) => d > new Date())
        .default(() => new Date(Date.now() + 30 * 86400000)),
    })
    .parse(req.body);
  const apiKey = "qf_" + secret();
  return {
    ...(await db.apiKey.create({
      data: { ...data, digest: digest(apiKey), projectId },
      select: keySelect,
    })),
    apiKey,
  };
});
route("delete", "/api-keys/:id", "developer", ({ projectId, id }) =>
  db.apiKey.delete({ where: { id, projectId }, select: keySelect }),
);

route("post", "/queues", "queues", ({ projectId, req }) =>
  engine.createQueue(projectId, req.body),
);
route("get", "/queues", "read", ({ projectId }) =>
  db.queue.findMany({ where: { projectId }, orderBy: { name: "asc" } }),
);
route("get", "/queues/:id", "read", ({ projectId, id }) =>
  db.queue.findUniqueOrThrow({ where: { id, projectId } }),
);
route("patch", "/queues/:id", "queues", ({ req, projectId, id }) =>
  db.queue.update({
    where: { id, projectId },
    data: queueSchema.partial().parse(req.body),
  }),
);
route("delete", "/queues/:id", "admin", ({ projectId, id }) =>
  db.$transaction(async (t) => {
    const where = { queueId: id, queue: { projectId }, deleted: true };
    await t.scheduleOccurrence.deleteMany({ where: { schedule: where } });
    await t.schedule.deleteMany({ where });
    return t.queue.delete({
      where: {
        id,
        projectId,
        archived: true,
        jobs: { none: {} },
        schedules: { none: {} },
      },
    });
  }),
);
route("get", "/queues/:id/stats", "read", ({ projectId, id }) =>
  engine.getQueueStats(projectId, id),
);
route("post", "/queues/:id/pause", "queues", ({ projectId, id }) =>
  engine.pauseQueue(projectId, id),
);
route("post", "/queues/:id/resume", "queues", ({ projectId, id }) =>
  engine.resumeQueue(projectId, id),
);
route(
  "post",
  "/queues/:id/drain",
  "queues",
  async ({ projectId, id, actor }) => {
    const q = await db.queue.findUniqueOrThrow({ where: { id, projectId } });
    ensure(q.paused, "Pause before draining", 409);
    const jobs = await db.job.findMany({
      where: { projectId, queueId: id, status: { in: engine.pending } },
      select: { id: true },
      take: 100,
    });
    for (const j of jobs)
      await engine.cancelJob(projectId, j.id, actor, "Queue drained");
    return { drained: jobs.length };
  },
);
const idem = (req: Request) =>
  z.string().min(1).max(150).optional().parse(req.get("Idempotency-Key"));
route("post", "/jobs", "jobs", ({ projectId, req }) =>
  engine.addJob(projectId, {
    ...req.body,
    idempotencyKey: idem(req) ?? req.body?.idempotencyKey,
  }),
);
route("post", "/jobs/bulk", "jobs", ({ projectId, req }) => {
  const items = z
    .array(z.record(z.string(), z.unknown()))
    .max(100)
    .parse(req.body?.jobs ?? req.body);
  const key = idem(req);
  return engine.addBulkJobs(
    projectId,
    key
      ? items.map((item, i) => ({ ...item, idempotencyKey: key + ":" + i }))
      : items,
  );
});
const filters = z.object({
  q: z.string().max(128).optional(),
  status: z.enum(Status).optional(),
  queue: z.string().optional(),
  worker: z.string().optional(),
  priority: z.coerce.number().int().optional(),
  from: date.optional(),
  to: date.optional(),
  sort: z.enum(["seq", "priority", "duration", "createdAt"]).default("seq"),
  direction: z.enum(["asc", "desc"]).default("desc"),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().positive().max(100).default(30),
});
async function listJobs({ req, projectId }: Context, dead: boolean) {
  const f = filters.parse(req.query);
  const where: Prisma.JobWhereInput = {
    projectId,
    status: dead ? "DEAD" : f.status,
    queue: f.queue ? { name: f.queue } : undefined,
    workerId: f.worker,
    priority: f.priority,
    createdAt: { gte: f.from, lte: f.to },
    OR: f.q
      ? [
          { id: { contains: f.q } },
          { name: { contains: f.q, mode: "insensitive" } },
        ]
      : undefined,
  };
  if (f.cursor)
    await db.job.findUniqueOrThrow({
      where: { id: f.cursor, projectId },
      select: { id: true },
    });
  const items = await db.job.findMany({
    where,
    orderBy: [{ [f.sort]: f.direction }, { seq: f.direction }],
    take: f.limit + 1,
    ...(f.cursor ? { cursor: { id: f.cursor }, skip: 1 } : {}),
    include: { queue: { select: { name: true } } },
    omit: {
      payload: true,
      result: true,
      metadata: true,
      idempotencyKey: true,
      token: true,
    },
  });
  const more = items.length > f.limit;
  if (more) items.pop();
  return { items, next: more ? items.at(-1)?.id : null };
}
for (const path of ["/jobs", "/dead-letters"]) {
  route("get", path, "read", (c) => listJobs(c, path === "/dead-letters"));
  route("get", path + "/:id", "read", async ({ projectId, id, role }) => {
    const j = await engine.getJob(projectId, id);
    ensure(path === "/jobs" || j.status === "DEAD");
    if (j.dead && role !== "OWNER" && role !== "ADMIN") j.dead.stack = null;
    return j;
  });
  route("post", path + "/:id/replay", "jobs", ({ projectId, id, req }) =>
    engine.replayJob(
      projectId,
      id,
      idem(req) ?? randomUUID(),
      req.body?.payload,
    ),
  );
}
route(
  "post",
  "/dead-letters/replay-bulk",
  "jobs",
  async ({ projectId, req }) => {
    const { ids } = z
      .object({ ids: z.array(z.string().uuid()).min(1).max(100) })
      .parse(req.body);
    const batch = idem(req) ?? randomUUID();
    const results = [];
    for (const id of new Set(ids))
      results.push(await engine.replayJob(projectId, id, batch + ":" + id));
    return results;
  },
);
route("post", "/jobs/:id/retry", "jobs", ({ projectId, id, req }) =>
  engine.retryJob(projectId, id, idem(req) ?? randomUUID()),
);
route("post", "/jobs/:id/cancel", "jobs", ({ projectId, id, actor, req }) =>
  engine.cancelJob(
    projectId,
    id,
    actor,
    z.string().max(256).optional().parse(req.body?.reason),
  ),
);
route("patch", "/jobs/:id/priority", "jobs", ({ projectId, id, req }) =>
  engine.reviseJob(
    projectId,
    id,
    z.object({ priority: z.int().min(1).max(5) }).parse(req.body),
  ),
);
route("patch", "/jobs/:id/reschedule", "jobs", ({ projectId, id, req }) =>
  engine.reviseJob(
    projectId,
    id,
    z.object({ scheduledAt: date }).parse(req.body),
  ),
);
route("delete", "/jobs/:id", "admin", async ({ projectId, id }) => {
  const job = await engine.getJob(projectId, id);
  ensure(
    job.completedAt &&
      Date.now() - +job.completedAt >= job.queue.retentionDays * 86400000,
    "Retention window still active",
    409,
  );
  return db.job.delete({ where: { id, projectId }, select: { id: true } });
});
route("get", "/jobs/:id/attempts", "read", ({ projectId, id }) =>
  db.jobAttempt.findMany({
    where: { job: { projectId, id } },
    omit: { id: true },
    orderBy: { number: "desc" },
  }),
);
route("get", "/jobs/:id/history", "read", ({ projectId, id }) =>
  db.jobStateTransition.findMany({
    where: { job: { projectId, id } },
    orderBy: { id: "asc" },
  }),
);
for (const path of ["/logs", "/jobs/:id/logs"])
  route("get", path, "read", ({ req, projectId, id }) => {
    const f = z
      .object({
        level: z.string().optional(),
        queue: z.string().optional(),
        q: z.string().optional(),
        cursor: z.coerce.number().int().optional(),
      })
      .parse(req.query);
    return db.jobLog.findMany({
      where: {
        job: { projectId, id: id || undefined, queue: { name: f.queue } },
        level: f.level,
        id: { lt: f.cursor },
        message: { contains: f.q, mode: "insensitive" },
      },
      take: 100,
      orderBy: { id: "desc" },
      include: {
        job: { select: { traceId: true, queue: { select: { name: true } } } },
      },
    });
  });
route("get", "/workers", "read", ({ projectId }) =>
  db.worker.findMany({
    where: { projectId },
    take: 200,
    orderBy: { lastHeartbeat: "desc" },
  }),
);
route("get", "/workers/:id", "read", ({ projectId, id }) =>
  db.worker.findUniqueOrThrow({ where: { projectId, id } }),
);
route("get", "/workers/:id/metrics", "read", ({ projectId, id }) =>
  db.workerHeartbeat.findMany({
    where: { worker: { projectId, id } },
    orderBy: { createdAt: "desc" },
    take: 60,
  }),
);
route("post", "/workers/:id/drain", "admin", ({ projectId, id, req }) =>
  db.worker.update({
    where: { id, projectId },
    data: { draining: z.boolean().default(true).parse(req.body?.draining) },
  }),
);
route("get", "/schedules", "read", ({ projectId }) =>
  db.schedule.findMany({
    where: { queue: { projectId }, deleted: false },
    include: {
      queue: { select: { name: true } },
      occurrences: {
        take: 1,
        orderBy: { due: "desc" },
        include: { job: { select: { status: true } } },
      },
    },
    orderBy: { next: "asc" },
  }),
);
route("post", "/schedules", "schedules", async ({ projectId, req }) =>
  db.schedule.create({ data: await scheduleData(projectId, req.body) }),
);
route("post", "/schedules/preview", "read", async ({ projectId, req }) => {
  const s = await scheduleData(projectId, req.body);
  return preview(s, s.next);
});
route("get", "/schedules/:id", "read", async ({ projectId, id }) => {
  const s = await db.schedule.findUniqueOrThrow({
    where: { id, queue: { projectId }, deleted: false },
    include: {
      occurrences: {
        take: 100,
        orderBy: { due: "desc" },
        include: { job: { select: { status: true } } },
      },
    },
  });
  return { ...s, preview: preview(s, s.next, s.executions) };
});
route(
  "patch",
  "/schedules/:id",
  "schedules",
  async ({ projectId, id, req }) => {
    const s = await db.schedule.findUniqueOrThrow({
      where: { id, queue: { projectId }, deleted: false },
      include: { queue: true },
    });
    const data = await scheduleData(
      projectId,
      {
        ...s,
        queue: s.queue.name,
        cron: s.cron ?? undefined,
        intervalMs: s.intervalMs ?? undefined,
        limit: s.limit ?? undefined,
        start: s.start.toISOString(),
        end: s.end?.toISOString(),
        ...req.body,
      },
      s.executions,
    );
    return db.schedule.update({
      where: { id, executions: s.executions, deleted: false },
      data: { ...data, next: nextAt(data, new Date(), s.executions) },
    });
  },
);
for (const action of ["pause", "resume", "delete"])
  route(
    action === "delete" ? "delete" : "post",
    "/schedules/:id" + (action === "delete" ? "" : "/" + action),
    "schedules",
    ({ projectId, id }) =>
      db.schedule.update({
        where: { id, queue: { projectId }, deleted: false },
        data: { paused: action !== "resume", deleted: action === "delete" },
      }),
  );
route(
  "post",
  "/schedules/:id/run",
  "schedules",
  async ({ projectId, id, req }) => {
    const s = await db.schedule.findUniqueOrThrow({
      where: { id, queue: { projectId }, deleted: false },
      include: { queue: true },
    });
    return engine.addJob(projectId, {
      queue: s.queue.name,
      name: s.name,
      payload: s.payload,
      metadata: { schedule: id },
      idempotencyKey: idem(req),
    });
  },
);
for (const section of [
  "overview",
  "throughput",
  "latency",
  "failures",
  "workers",
  "queues",
])
  route("get", "/analytics/" + section, "read", ({ projectId, req }) => {
    const f = z
      .object({
        from: date.optional(),
        to: date.optional(),
        queueId: z.string().optional(),
      })
      .parse(req.query);
    const from = f.from ?? new Date(Date.now() - 86400000),
      to = f.to ?? new Date();
    ensure(+to > +from && +to - +from <= 366 * 86400000, "Invalid range", 400);
    return analytics(projectId, from, to, f.queueId);
  });
api.get("/openapi.json", (_, res) => res.json(spec));
app.use("/docs", swagger.serve, swagger.setup(spec));
app.use((_, res) => res.status(404).json({ error: "Route not found" }));
const handle: ErrorRequestHandler = (e, req, res, _next) => {
  let status = 500,
    message = "Service error";
  if (e instanceof Fault) {
    status = e.status;
    message = e.message;
  } else if (e instanceof z.ZodError) {
    status = 400;
    message = e.issues
      .map((i) => i.path.join(".") + " " + i.message)
      .join(", ");
  } else if (
    e instanceof Prisma.PrismaClientKnownRequestError &&
    ["P2002", "P2003", "P2025"].includes(e.code)
  ) {
    status = e.code === "P2025" ? 404 : 409;
    message = status === 404 ? "Not found" : "Duplicate or conflicting record";
  } else if (e.status === 400 || e.status === 413) {
    status = e.status;
    message = "Invalid or oversized body";
  } else
    logger.error({
      requestId: res.get("X-Request-Id"),
      path: req.path,
      error: redact(String(e)),
    });
  res
    .status(status)
    .json({ error: message, requestId: res.get("X-Request-Id") });
};
app.use(handle);
