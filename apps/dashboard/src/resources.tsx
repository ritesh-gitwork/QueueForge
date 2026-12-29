import { useState, type FormEvent } from "react";
import {
  Layers3,
  Pause,
  Play,
  Settings,
  CalendarClock,
  Trash2,
  Server,
} from "lucide-react";
import cronstrue from "cronstrue";
import {
  act,
  notify,
  client,
  set,
  stamp,
  ms,
  fmt,
  short,
  request,
  useData,
  Badge,
  Loading,
  Modal,
  type Schedule,
  type Queue,
  type Worker,
  type Stats,
  type Page,
} from "./lib";
import { JobForm, JobTable, iso, fields } from "./jobs";
import { Chart } from "./overview";

export function QueueForm({
  queue,
  onDone,
}: {
  queue?: Queue;
  onDone?: () => void;
}) {
  const q = queue;
  async function submit(e: FormEvent<HTMLFormElement>) {
    const f = fields(e);
    const body = {
      name: f.name,
      concurrency: +f.concurrency,
      priority: +f.priority,
      rate: +f.rate,
      retentionDays: +f.retentionDays,
      timeout: +f.timeout,
      maxAttempts: +f.maxAttempts,
      agingMs: +f.agingMs,
      backoff: { type: f.type, delay: +f.delay, maxDelay: +f.maxDelay },
    };
    if (
      await act(
        "/queues" + (q ? "/" + q.id : ""),
        body,
        q ? "PATCH" : "POST",
        q ? "Queue updated" : "Queue created",
      )
    )
      onDone?.();
  }
  return (
    <form onSubmit={submit}>
      <label>
        Queue name
        <input
          required
          name="name"
          defaultValue={q?.name}
          placeholder="emails"
        />
      </label>
      <div className="grid2">
        {(
          [
            ["concurrency", "Concurrency", q?.concurrency ?? 10],
            ["priority", "Default priority (1–5)", q?.priority ?? 3],
            ["rate", "Jobs / second (0 unlimited)", q?.rate ?? 0],
            ["retentionDays", "Retention (days)", q?.retentionDays ?? 30],
            ["timeout", "Timeout (ms)", q?.timeout ?? 60000],
            ["maxAttempts", "Max attempts", q?.maxAttempts ?? 3],
            ["agingMs", "Aging (ms, 0 disables)", q?.agingMs ?? 300000],
            ["delay", "Base delay (ms)", q?.backoff.delay ?? 1000],
            ["maxDelay", "Max delay (ms)", q?.backoff.maxDelay ?? 60000],
          ] as const
        ).map(([name, label, value]) => (
          <label key={name}>
            {label}
            <input
              name={name}
              type="number"
              required
              min="0"
              defaultValue={value}
            />
          </label>
        ))}
        <label>
          Retry policy
          <select name="type" defaultValue={q?.backoff.type ?? "jitter"}>
            {["jitter", "exponential", "fixed", "linear"].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
      </div>
      <button className="primary">{q ? "Save changes" : "Create queue"}</button>
    </form>
  );
}
function QueueDetail({ q, close }: { q: Queue; close: () => void }) {
  const path = "/queues/" + q.id;
  const { data } = useData<Page>("/jobs?queue=" + q.name);
  const workers = useData<Worker[]>("/workers");
  const stats = useData<Stats>("/analytics/overview?queueId=" + q.id);
  async function drain() {
    if (
      !confirm(
        "Cancel all pending jobs? Pause the queue and stop producers first.",
      )
    )
      return;
    try {
      let n = 0;
      for (let batch = 0; batch < 100; batch++) {
        const { drained } = await request<{ drained: number }>(
          path + "/drain",
          "POST",
        );
        n += drained;
        if (drained < 100) break;
      }
      notify(n + " jobs drained");
      void client.invalidateQueries();
    } catch (e) {
      notify(String(e));
    }
  }
  return (
    <Modal title={q.name} close={close}>
      <div className="stack">
        {stats.data && (
          <>
            <p>
              Last day · {fmt(stats.data.perMinute, 3)} attempts/min ·{" "}
              {ms(stats.data.wait)} wait · {ms(stats.data.duration)} execution
            </p>
            <Chart
              points={stats.data.points}
              keys={["completed", "failed"]}
              height={150}
            />
          </>
        )}
        <h3>Assigned workers</h3>
        {workers.data
          ?.filter(
            (w) =>
              w.queues.some((n) => n === "*" || n === q.name) &&
              w.status !== "OFFLINE",
          )
          .map((w) => (
            <code key={w.id}>{short(w.id)}</code>
          ))}
        <JobTable jobs={data?.items ?? []} compact />
        <QueueForm queue={q} onDone={close} />
        <div className="row wrap">
          <button disabled={!q.paused} onClick={drain}>
            Drain queue
          </button>
          <button
            onClick={() =>
              confirm("Change archive status?") &&
              act(path, { archived: !q.archived }, "PATCH").then(close)
            }
          >
            {q.archived ? "Unarchive" : "Archive"}
          </button>
          {q.archived && (
            <button
              className="danger"
              onClick={() =>
                confirm("Delete empty queue?") &&
                act(path, {}, "DELETE").then(close)
              }
            >
              Delete queue
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
export function Queues() {
  const { data, error } = useData<Queue[]>("/queues"),
    [open, show] = useState(""),
    [table, toggle] = useState(false);
  const stats = useData<Stats>("/analytics/queues");
  if (!data) return <Loading error={error} />;
  const current = data.find((q) => q.id === open);
  return (
    <div className="stack">
      <div className="bar">
        <p>Job counts and throughput over the last 24 hours</p>
        <button onClick={() => toggle(!table)}>
          {table ? "Card view" : "Table view"}
        </button>
      </div>
      {!data.length && (
        <div className="empty">Create a queue to start accepting jobs.</div>
      )}
      <div className={table ? "stack" : "cards"}>
        {data.map((q) => {
          const rows = stats.data?.queues.filter((r) => r.queueId === q.id);
          const count = (s: string) =>
            rows?.find((r) => r.status === s)?.count ?? 0;
          return (
            <section
              className={"panel stack " + (table ? "horizontal" : "")}
              key={q.id}
            >
              <div className="bar">
                <h2>
                  <Layers3 />
                  {q.name}
                </h2>
                <Badge
                  value={
                    q.archived ? "ARCHIVED" : q.paused ? "PAUSED" : "ONLINE"
                  }
                />
              </div>
              <div className="bar">
                {["WAITING", "ACTIVE", "COMPLETED", "DEAD"].map((s, i) => (
                  <div key={s}>
                    <small>
                      {["Waiting", "Active", "Completed", "Failed"][i]}
                    </small>
                    <h2>{count(s)}</h2>
                  </div>
                ))}
              </div>
              <small>
                {q.concurrency} slots ·{" "}
                {q.rate ? q.rate + "/s" : "Unlimited rate"} · {q.backoff.type} ·{" "}
                {q.maxAttempts} attempts
              </small>
              <small>
                {count("COMPLETED")} completed/day ·{" "}
                {fmt((count("ACTIVE") / q.concurrency) * 100)}% saturation
              </small>
              <div className="row">
                <button onClick={() => show(q.id)}>
                  <Settings />
                  Inspect
                </button>
                <button
                  onClick={() =>
                    act("/queues/" + q.id + (q.paused ? "/resume" : "/pause"))
                  }
                >
                  {q.paused ? <Play /> : <Pause />}
                  {q.paused ? "Resume" : "Pause"}
                </button>
              </div>
            </section>
          );
        })}
      </div>
      {current && <QueueDetail q={current} close={() => show("")} />}
    </div>
  );
}
function WorkerDetail({
  worker: w,
  close,
}: {
  worker: Worker;
  close: () => void;
}) {
  const { data } = useData<
    { createdAt: string; cpu: number; memory: number }[]
  >("/workers/" + w.id + "/metrics");
  const jobs = useData<Page>("/jobs?worker=" + w.id);
  return (
    <Modal title="Worker details" close={close}>
      <div className="stack">
        <code>{w.id}</code>
        <p>
          {w.hostname} · PID {w.pid} · Queues {w.queues.join(", ")} · Average{" "}
          {ms(w.totalMs / (w.processed || 1))}
        </p>
        <h3>CPU (%) and memory (MiB)</h3>
        <Chart
          points={[...(data ?? [])].reverse()}
          keys={["cpu", "memory"]}
          x="createdAt"
        />
        <button
          onClick={() =>
            confirm("Change worker availability for this project?") &&
            act("/workers/" + w.id + "/drain", { draining: !w.draining }).then(
              close,
            )
          }
        >
          {w.draining ? "Resume worker" : "Drain worker"}
        </button>
        <h3>Current and recent jobs</h3>
        <JobTable jobs={jobs.data?.items ?? []} compact />
      </div>
    </Modal>
  );
}
export function Workers() {
  const [open, show] = useState("");
  const { data, error } = useData<Worker[]>("/workers", 5000);
  if (!data) return <Loading error={error} />;
  const current = data.find((w) => w.id === open);
  return (
    <div className="cards">
      {!data.length && <p>Waiting for workers to register…</p>}
      {data.map((w) => (
        <section key={w.id} className="panel stack">
          <div className="bar">
            <h2>
              <Server />
              {short(w.id)}
            </h2>
            <Badge value={w.status} />
          </div>
          <p>
            {w.hostname} · {fmt(w.uptime / 60)} min uptime
          </p>
          <div className="bar">
            <small>CPU {fmt(w.cpu)}%</small>
            <small>{fmt(w.memory)} MiB</small>
            <small>
              {w.active}/{w.concurrency} slots
            </small>
          </div>
          <progress value={w.active} max={w.concurrency} />
          <div className="bar">
            <b>{w.processed} processed</b>
            <b>{w.failed} failed</b>
          </div>
          <small>Heartbeat · {stamp(w.lastHeartbeat)}</small>
          <button onClick={() => show(w.id)}>Inspect worker</button>
        </section>
      ))}
      {current && <WorkerDetail worker={current} close={() => show("")} />}
    </div>
  );
}
export function ScheduleForm() {
  const [job, save] = useState<Record<string, unknown>>(),
    [cron, expression] = useState("*/5 * * * *"),
    [interval, mode] = useState(false),
    [dates, preview] = useState<string[]>([]);
  if (!job) return <JobForm schedule onSave={save} />;
  let description = "";
  try {
    description = cronstrue.toString(cron);
  } catch {
    description = "Invalid cron expression";
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    const f = fields(e);
    const data = {
      ...job,
      cron: interval ? undefined : cron,
      intervalMs: +f.intervalMs || undefined,
      timezone: f.timezone,
      start: iso(f.start),
      end: iso(f.end),
      limit: +f.limit || undefined,
      policy: f.policy,
      catchUp: +f.catchUp,
    };
    if ((e.nativeEvent as SubmitEvent).submitter?.id === "preview") {
      try {
        preview(await request<string[]>("/schedules/preview", "POST", data));
      } catch (e) {
        notify(String(e));
      }
    } else await act("/schedules", data, "POST", "Schedule created");
  }
  return (
    <form onSubmit={submit}>
      <label>
        Frequency
        <select onChange={(e) => mode(e.target.value === "Interval")}>
          <option>Cron</option>
          <option>Interval</option>
        </select>
      </label>
      {interval ? (
        <label>
          Interval (ms)
          <input
            type="number"
            min={1000}
            defaultValue={60000}
            name="intervalMs"
          />
        </label>
      ) : (
        <label>
          Cron expression
          <input value={cron} onChange={(e) => expression(e.target.value)} />
          <small>{description}</small>
        </label>
      )}
      <div className="grid2">
        <label>
          Timezone
          <select name="timezone">
            {["UTC", ...Intl.supportedValuesOf("timeZone")].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <label>
          Execution limit
          <input name="limit" type="number" min={1} />
        </label>
        <label>
          Start (local)
          <input type="datetime-local" name="start" />
        </label>
        <label>
          End (local)
          <input type="datetime-local" name="end" />
        </label>
        <label>
          Missed executions
          <select name="policy">
            <option>once</option>
            <option>skip</option>
            <option>catch-up</option>
          </select>
        </label>
        <label>
          Catch-up limit
          <input
            name="catchUp"
            type="number"
            max="50"
            min="1"
            defaultValue="5"
          />
        </label>
      </div>
      <button id="preview">Preview next five runs</button>
      {dates.map((d) => (
        <code key={d}>{stamp(d)}</code>
      ))}
      <button className="primary">Create schedule</button>
    </form>
  );
}
function Occurrences({ id }: { id: string }) {
  const { data } = useData<Schedule>("/schedules/" + id);
  return (
    <div className="stack">
      <h3>Coming up</h3>
      {data?.preview.map((d) => (
        <code key={d}>{stamp(d)}</code>
      ))}
      <h3>Run history</h3>
      {data?.occurrences.map((o) => (
        <button
          key={o.due}
          disabled={!o.jobId}
          onClick={() => set({ dialog: o.jobId })}
        >
          {stamp(o.due)} · {o.job?.status ?? "Expired"}
        </button>
      ))}
    </div>
  );
}
export function Schedules() {
  const { data, error } = useData<Schedule[]>("/schedules");
  if (!data) return <Loading error={error} />;
  if (!data.length)
    return (
      <div className="panel empty">
        <CalendarClock />
        No recurring jobs yet
      </div>
    );
  return (
    <div className="cards">
      {data.map((s) => {
        const path = "/schedules/" + s.id;
        return (
          <section className="panel stack" key={s.id}>
            <div className="bar">
              <h2>{s.name}</h2>
              <Badge
                value={s.paused ? "PAUSED" : s.next ? "ONLINE" : "COMPLETED"}
              />
            </div>
            <code>
              {s.queue.name} · {s.cron || s.intervalMs + " ms"} · {s.timezone}
            </code>
            <p>Next · {stamp(s.next ?? undefined)}</p>
            <small>
              {s.executions} runs · Last {s.occurrences[0]?.job?.status ?? "—"}
            </small>
            <div className="row wrap">
              <button
                onClick={() => act(path + "/run", {}, "POST", "Submitted")}
              >
                Run now
              </button>
              <button
                onClick={() => act(path + (s.paused ? "/resume" : "/pause"))}
              >
                {s.paused ? "Resume" : "Pause"}
              </button>
              <button
                title="Delete"
                onClick={() =>
                  confirm("Delete this schedule?") && act(path, {}, "DELETE")
                }
              >
                <Trash2 />
              </button>
            </div>
            <details>
              <summary>Execution history</summary>
              <Occurrences id={s.id} />
            </details>
          </section>
        );
      })}
    </div>
  );
}
