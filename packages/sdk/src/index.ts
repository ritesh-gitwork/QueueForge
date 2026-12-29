import { io } from "socket.io-client";

export type Data = Record<string, unknown>;
export type Backoff = {
  type: "fixed" | "linear" | "exponential" | "jitter";
  delay: number;
  maxDelay?: number;
};
export interface Defaults {
  priority?: 1 | 2 | 3 | 4 | 5;
  timeout?: number;
  maxAttempts?: number;
  backoff?: Backoff;
}
export interface Submission<T = Data> extends Defaults {
  name: string;
  queue: string;
  payload: T;
  delay?: number;
  scheduledAt?: string;
  idempotencyKey?: string;
  tags?: string[];
  metadata?: Data;
}
export type Status =
  | "WAITING"
  | "ACTIVE"
  | "CANCEL_REQUESTED"
  | "CANCELLED"
  | "COMPLETED"
  | "DEAD"
  | "RETRYING"
  | "FAILED"
  | "DELAYED";
export interface Job<T = Data, R = unknown> extends Defaults {
  id: string;
  name: string;
  payload: T;
  status: Status;
  result: R | null;
  error: string | null;
  queueId: string;
  attemptsMade: number;
  progress: number;
  scheduledAt: string;
  traceId: string;
}
export interface QueueOptions extends Defaults {
  name: string;
  rate?: number;
  concurrency?: number;
  agingMs?: number;
  retentionDays?: number;
  archived?: boolean;
}
export interface Queue extends QueueOptions {
  id: string;
  paused: boolean;
}
export interface Recurrence {
  queue: string;
  name: string;
  payload: Data;
  cron?: string;
  intervalMs?: number;
  timezone?: string;
  start?: string;
  end?: string;
  limit?: number;
  policy?: "once" | "skip" | "catch-up";
  catchUp?: number;
}
export interface Schedule extends Recurrence {
  id: string;
  next: string | null;
  executions: number;
  paused: boolean;
}
export interface Options {
  signal?: AbortSignal;
  idempotencyKey?: string;
  timeout?: number;
}
export class QueueForgeError extends Error {
  constructor(
    message: string,
    public status: number,
    public requestId?: string,
  ) {
    super(message);
  }
}
const path = encodeURIComponent;
export class QueueForge {
  constructor(
    private config: {
      apiKey: string;
      baseUrl: string;
      timeout?: number;
      realtimeUrl?: string;
    },
  ) {}
  private async call<T>(
    route: string,
    method = "GET",
    body?: unknown,
    options: Options = {},
  ): Promise<T> {
    const { apiKey, baseUrl, timeout } = this.config;
    const signal = AbortSignal.any([
      AbortSignal.timeout(options.timeout ?? timeout ?? 10000),
      ...(options.signal ? [options.signal] : []),
    ]);
    const headers: Record<string, string> = {
      Authorization: "Bearer " + apiKey,
      "Content-Type": "application/json",
    };
    if (options.idempotencyKey)
      headers["Idempotency-Key"] = options.idempotencyKey;
    for (let n = 0; ; n++) {
      try {
        const r = await fetch(baseUrl.replace(/\/$/, "") + route, {
          headers,
          method,
          body: JSON.stringify(body),
          signal,
          redirect: "error",
        });
        const value = await r.json();
        if (!r.ok)
          throw new QueueForgeError(value.error, r.status, value.requestId);
        return value.data;
      } catch (e) {
        if (
          signal.aborted ||
          n >= 2 ||
          (method !== "GET" && !options.idempotencyKey) ||
          (e instanceof QueueForgeError && e.status < 500)
        )
          throw e;
        await new Promise((r) => setTimeout(r, 100 * 2 ** n));
      }
    }
  }
  jobs = {
    add: <T, R = unknown>(data: Submission<T>, o?: Options) =>
      this.call<Job<T, R>>("/jobs", "POST", data, {
        idempotencyKey: data.idempotencyKey,
        ...o,
      }),
    bulk: <T>(jobs: Submission<T>[], o?: Options) =>
      this.call<Job<T>[]>("/jobs/bulk", "POST", { jobs }, o),
    get: <T = Data, R = unknown>(id: string, o?: Options) =>
      this.call<Job<T, R>>("/jobs/" + path(id), "GET", undefined, o),
    cancel: (id: string, reason?: string, o?: Options) =>
      this.call<Job>(
        "/jobs/" + path(id) + "/cancel",
        "POST",
        { reason },
        { signal: o?.signal, timeout: o?.timeout },
      ),
    retry: (id: string, o?: Options) =>
      this.call<Job>("/jobs/" + path(id) + "/retry", "POST", {}, o),
    replay: (id: string, payload?: Data, o?: Options) =>
      this.call<Job>("/jobs/" + path(id) + "/replay", "POST", { payload }, o),
    wait: async (id: string, o: Options = {}) => {
      const signal = AbortSignal.any([
        AbortSignal.timeout(o.timeout ?? 60000),
        ...(o.signal ? [o.signal] : []),
      ]);
      for (;;) {
        const job = await this.jobs.get(id, { signal });
        if (["CANCELLED", "COMPLETED", "DEAD"].includes(job.status)) return job;
        await new Promise((r) => setTimeout(r, 250));
      }
    },
  };
  queues = {
    create: (q: QueueOptions) => this.call<Queue>("/queues", "POST", q),
    list: () => this.call<Queue[]>("/queues"),
    update: (id: string, q: Partial<QueueOptions>) =>
      this.call<Queue>("/queues/" + path(id), "PATCH", q),
    pause: (id: string) =>
      this.call<Queue>("/queues/" + path(id) + "/pause", "POST", {}),
    resume: (id: string) =>
      this.call<Queue>("/queues/" + path(id) + "/resume", "POST", {}),
    drain: (id: string) =>
      this.call<{ drained: number }>(
        "/queues/" + path(id) + "/drain",
        "POST",
        {},
      ),
    delete: (id: string) => this.call<Queue>("/queues/" + path(id), "DELETE"),
    stats: (id: string) =>
      this.call<Partial<Record<Status, number>>>(
        "/queues/" + path(id) + "/stats",
      ),
  };
  schedules = {
    create: (data: Recurrence) =>
      this.call<Schedule>("/schedules", "POST", data),
    list: () => this.call<Schedule[]>("/schedules"),
    pause: (id: string) =>
      this.call<Schedule>("/schedules/" + path(id) + "/pause", "POST", {}),
    resume: (id: string) =>
      this.call<Schedule>("/schedules/" + path(id) + "/resume", "POST", {}),
    run: (id: string) =>
      this.call<Job>("/schedules/" + path(id) + "/run", "POST", {}),
    delete: (id: string) =>
      this.call<Schedule>("/schedules/" + path(id), "DELETE"),
  };
  subscribe(listener: (event: { id: string; type: string }) => void) {
    const socket = io(
      this.config.realtimeUrl ?? new URL(this.config.baseUrl).origin,
      { auth: { apiKey: this.config.apiKey } },
    );
    socket.on("change", listener);
    return () => {
      socket.disconnect();
    };
  }
}
