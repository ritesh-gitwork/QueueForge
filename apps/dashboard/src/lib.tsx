import { useQuery, QueryClient } from "@tanstack/react-query";
import { create } from "zustand";
import * as Dialog from "@radix-ui/react-dialog";
import { Copy, X, Download, LoaderCircle } from "lucide-react";
import { type ReactNode, useState } from "react";
import type {
  Job as Base,
  Queue as BaseQueue,
  Schedule as BaseSchedule,
} from "../../../packages/sdk/src/index";
export type Queue = Required<BaseQueue>;
export type Job = Required<Base> & {
  queue: { name: string };
  createdAt: string;
  completedAt: string;
  duration: number;
  workerId: string;
  metadata: unknown;
  tags: string[];
  dead?: { reason: string; stack: string };
  replayOf: string;
};
export type Page = { items: Job[]; next: string | null };
export type Worker = {
  id: string;
  status: string;
  hostname: string;
  pid: number;
  concurrency: number;
  active: number;
  processed: number;
  failed: number;
  queues: string[];
  lastHeartbeat: string;
  cpu: number;
  memory: number;
  draining: boolean;
  uptime: number;
  totalMs: number;
};
export type Schedule = Omit<BaseSchedule, "queue"> & {
  queue: { name: string };
  preview: string[];
  occurrences: { jobId: string; job?: { status: string }; due: string }[];
};
export type Stats = {
  total: number;
  waiting: number;
  active: number;
  completed: number;
  dead: number;
  online: number;
  perSecond: number;
  perMinute: number;
  successRate: number;
  duration: number;
  latency?: number[];
  wait: number;
  endToEnd: number;
  utilization: number;
  deadRate: number;
  failureRate: number;
  retryRate: number;
  schedulerLag: number;
  attempts: number;
  points: {
    time: number;
    completed: number;
    failed: number;
    latency: number;
  }[];
  utilizationHistory: { createdAt: string; utilization: number }[];
  history: { createdAt: string; depth: number; active: number }[];
  queues: {
    queueId: string;
    status: string;
    count: number;
    wait: number;
    duration: number;
  }[];
};
export type Project = {
  name: string;
  id: string;
  environment: string;
  members: { role: string }[];
};
export type User = { email: string; id: string; sessionId: string };
type UI = {
  project: string;
  dialog: string;
  toast: string;
  live: boolean;
  connected: boolean;
  filter: string;
};
export const ui = create<UI>(() => ({
  project: localStorage.project || "",
  dialog: "",
  toast: "",
  live: true,
  connected: false,
  filter: "",
}));
export const set = ui.setState;
export const client = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});
let timer: number;
export function notify(toast: string) {
  set({ toast });
  clearTimeout(timer);
  timer = window.setTimeout(() => set({ toast: "" }), 4300);
}
export function choose(project: string) {
  localStorage.project = project;
  set({ project, dialog: "", filter: "" });
  void client.invalidateQueries();
}
export function logout() {
  localStorage.removeItem("project");
  location.assign("/");
}
let refresh: Promise<Response> | undefined;
export async function request<T>(
  path: string,
  method = "GET",
  body?: unknown,
  key?: string,
  retry = true,
): Promise<T> {
  const headers: Record<string, string> = {
    "X-Project-Id": ui.getState().project,
    "Content-Type": "application/json",
  };
  if (key) headers["Idempotency-Key"] = key;
  const r = await fetch("/api/v1" + path, {
    method,
    headers,
    body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
  });
  if (
    r.status === 401 &&
    retry &&
    !["/auth/login", "/auth/register", "/auth/logout"].includes(path)
  ) {
    refresh ??= fetch("/api/v1/auth/refresh", {
      method: "POST",
      headers,
      body: "{}",
    }).finally(() => {
      refresh = undefined;
    });
    if ((await refresh).ok) return request(path, method, body, key, false);
    if (path !== "/auth/me") client.setQueryData(["identity"], null);
  }
  const data = await r.json();
  if (!r.ok) throw Error(data.error || r.statusText);
  return data.data;
}
export function useData<T>(path: string, interval = 10000, enabled = true) {
  const project = ui((s) => s.project),
    live = ui((s) => s.live);
  return useQuery({
    queryKey: [project, path],
    queryFn: () => request<T>(path),
    refetchInterval: live && interval ? interval : false,
    enabled,
  });
}
export async function act(
  path: string,
  body?: unknown,
  method = "POST",
  message = "Saved",
) {
  try {
    await request(path, method, body);
    notify(message);
    set({ dialog: "" });
    void client.invalidateQueries();
    return true;
  } catch (e) {
    notify(String(e));
    return false;
  }
}
export function qs(values: Record<string, string | undefined>) {
  return (
    "?" +
    new URLSearchParams(
      Object.entries(values).filter((p): p is [string, string] => !!p[1]),
    ).toString()
  );
}
export const stamp = (s?: string) => (s ? new Date(s).toLocaleString() : "—");
export const short = (id?: string) => id?.slice(0, 12) || "—";
export const fmt = (n: number, d = 1) =>
  n == null ? "—" : Number(n.toFixed(d)).toLocaleString();
export const percent = (n: number) => fmt(100 * n) + "%";
export const ms = (n: number) =>
  n == null ? "—" : n >= 1000 ? fmt(n / 1000, 2) + " s" : fmt(n, 0) + " ms";
export function download(text: string, name = "queueforge.json") {
  const url = URL.createObjectURL(new Blob([text]));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}
export function Code({ value }: { value: unknown }) {
  const text =
    typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? "—");
  return (
    <div className="code">
      <div className="flex gap-1">
        <button
          title="Copy"
          onClick={() =>
            navigator.clipboard.writeText(text).then(() => notify("Copied"))
          }
        >
          <Copy />
        </button>
        <button title="Download" onClick={() => download(text)}>
          <Download />
        </button>
      </div>
      <pre>{text}</pre>
    </div>
  );
}
export function Badge({ value }: { value: string }) {
  return (
    <span className={"badge " + value}>
      <i />
      {value.toLowerCase().replaceAll("_", " ")}
    </span>
  );
}
export function Loading({ error }: { error?: Error | null }) {
  return (
    <div className="empty">
      {error ? error.message : <LoaderCircle className="animate-spin" />}
    </div>
  );
}
export function Modal({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  return (
    <Dialog.Root open onOpenChange={(open) => !open && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content aria-describedby={undefined} className="modal">
          <div className="bar">
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close aria-label="Close">
              <X />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function Tabs({
  items,
  children,
}: {
  items: string[];
  children: (n: number) => ReactNode;
}) {
  const [n, select] = useState(0);
  return (
    <>
      <div className="tabs">
        {items.map((x, i) => (
          <button
            key={x}
            className={i === n ? "selected" : ""}
            onClick={() => select(i)}
          >
            {x}
          </button>
        ))}
      </div>
      {children(n)}
    </>
  );
}
export const demos: Record<string, object> = {
  "process-data": { values: [12, 34, 25, 57] },
  "send-email": { to: "demo@example.com", subject: "Welcome" },
  "generate-report": {},
  "resize-image": { size: 128 },
  "deliver-webhook": { message: "Hello" },
  "long-running": { ms: 15000 },
  "simulate-failure": { failures: 1 },
  "permanent-failure": {},
  "cpu-task": { iterations: 2000000 },
  cleanup: {},
};
export function useQueues() {
  return useData<Queue[]>("/queues").data ?? [];
}
