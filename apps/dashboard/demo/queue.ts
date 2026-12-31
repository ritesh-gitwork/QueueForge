import { retryDelay, transitions } from "../../../packages/shared/index";
import handlers, { type Input, type Event, type Task } from "./handlers";
import JobWorker from "./worker?worker&inline";

type Status = keyof typeof transitions;
export type Job = Input & {
  id: string;
  status: Status;
  due: number;
  attempts: number;
  progress: number;
  worker?: string;
  started?: number;
  duration?: number;
  result?: unknown;
  history: { at: number; status: Status; message: string }[];
};
export const terminal = (j: Job) =>
  ["COMPLETED", "DEAD", "CANCELLED"].includes(j.status);
type Slot = { name: string; thread?: Worker; job?: Job };

export class DemoQueue {
  jobs: Job[] = [];
  paused = false;
  slots: Slot[] = [{ name: "worker-01" }, { name: "worker-02" }];
  private timer?: number;
  private revision = 0;
  private listeners = new Set<() => void>();
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  snapshot = () => this.revision;
  private notify() {
    this.revision++;
    this.listeners.forEach((fn) => fn());
  }
  private transition(j: Job, status: Status, message: string) {
    if (!transitions[j.status].includes(status))
      throw Error("Invalid transition");
    j.status = status;
    j.history.push({ at: Date.now(), status, message });
  }
  add(input: Input, original?: string) {
    const at = Date.now();
    const status = input.delay ? "DELAYED" : "WAITING";
    const payload = handlers[input.name].schema.parse(input.payload);
    const job: Job = {
      ...input,
      payload,
      id: crypto.randomUUID(),
      due: at + input.delay,
      status,
      attempts: 0,
      progress: 0,
      history: [
        {
          at,
          status,
          message: original
            ? "Replayed from " + original.slice(0, 8)
            : input.delay
              ? "Scheduled in " + input.delay / 1000 + "s"
              : "Queued",
        },
      ],
    };
    this.jobs.push(job);
    this.pump();
    return job;
  }
  toggle() {
    this.paused = !this.paused;
    this.pump();
  }
  cancel(j: Job) {
    if (terminal(j)) return;
    const slot = this.slots.find((s) => s.job === j);
    if (slot) {
      this.transition(j, "CANCEL_REQUESTED", "Cancellation requested");
      this.release(slot);
    }
    this.transition(j, "CANCELLED", "Cancelled by user");
    this.pump();
  }
  reset() {
    for (const slot of this.slots) this.release(slot);
    this.jobs = [];
    this.paused = false;
    this.pump();
  }
  examples() {
    const add = (name: Input["name"], priority: number, delay = 0) =>
      this.add({
        name,
        payload: handlers[name].example,
        priority,
        maxAttempts: 3,
        delay,
      });
    add("process-data", 3);
    add("simulate-failure", 2);
    add("cpu-task", 4);
    add("permanent-failure", 3);
    add("long-running", 2);
    add("process-data", 1, 6000);
  }
  private pump() {
    window.clearTimeout(this.timer);
    const now = Date.now();
    let next = Infinity;
    for (const job of this.jobs) {
      if (job.status !== "DELAYED" && job.status !== "RETRYING") continue;
      if (job.due <= now)
        this.transition(job, "WAITING", "Ready for execution");
      else next = Math.min(next, job.due);
    }
    if (Number.isFinite(next))
      this.timer = window.setTimeout(() => this.pump(), next - now);
    if (!this.paused) {
      // Stable sort preserves submission order within a priority level.
      const ready = this.jobs
        .filter((j) => j.status === "WAITING")
        .sort((a, b) => a.priority - b.priority);
      for (const slot of this.slots) {
        if (slot.job) continue;
        const job = ready.shift();
        if (job) this.start(slot, job);
      }
    }
    this.notify();
  }
  private release(slot: Slot) {
    if (slot.job) slot.job.duration = performance.now() - slot.job.started!;
    slot.thread?.terminate();
    slot.thread = undefined;
    slot.job = undefined;
  }
  private start(slot: Slot, job: Job) {
    job.attempts++;
    job.worker = slot.name;
    job.started = performance.now();
    job.duration = undefined;
    job.progress = 0;
    this.transition(
      job,
      "ACTIVE",
      slot.name + " started attempt " + job.attempts,
    );
    slot.job = job;
    try {
      const thread = new JobWorker();
      slot.thread = thread;
      thread.onmessage = ({ data }: MessageEvent<Event>) => {
        // A cancelled worker may already have queued a final message.
        if (slot.thread === thread) this.receive(slot, data);
      };
      thread.onerror = () => {
        if (slot.thread === thread)
          this.receive(slot, {
            kind: "error",
            message: "Worker failed to execute",
            permanent: true,
          });
      };
      thread.postMessage({
        name: job.name,
        payload: job.payload,
        attempt: job.attempts,
      } satisfies Task);
    } catch {
      // Report startup failure after this dispatch pass has finished.
      queueMicrotask(() => {
        if (slot.job === job)
          this.receive(slot, {
            kind: "error",
            message: "Web Workers unavailable in this browser",
            permanent: true,
          });
      });
    }
  }
  private receive(slot: Slot, event: Event) {
    const j = slot.job!;
    if (event.kind === "progress") {
      j.progress = event.value;
      this.notify();
      return;
    }
    this.release(slot);
    if (event.kind === "done") {
      j.result = event.result;
      j.progress = 100;
      this.transition(j, "COMPLETED", "Result saved in this tab");
    } else {
      this.transition(j, "FAILED", event.message);
      if (event.permanent || j.attempts >= j.maxAttempts) {
        this.transition(
          j,
          "DEAD",
          event.permanent ? "Permanent failure" : "Attempt limit reached",
        );
      } else {
        const wait = retryDelay(
          { type: "exponential", delay: 1500 },
          j.attempts,
        );
        j.due = Date.now() + wait;
        this.transition(j, "RETRYING", "Retry in " + wait / 1000 + "s");
      }
    }
    this.pump();
  }
}
