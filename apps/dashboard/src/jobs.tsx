import { Textarea } from "./components/ui/textarea";
import { useState, type FormEvent, useEffect, useRef } from "react";
import {
  Download,
  Search,
  Pause,
  Play,
  ChevronRight,
  PackageOpen,
  RefreshCw,
} from "lucide-react";
import { Link } from "react-router-dom";
import { z } from "zod";
import {
  act,
  ui,
  set,
  useQueues,
  useData,
  client,
  request,
  notify,
  qs,
  ms,
  short,
  stamp,
  Code,
  Tabs,
  Badge,
  Loading,
  demos,
  download,
  type Job,
  type Page,
} from "./lib";
export const states = [
  "WAITING",
  "ACTIVE",
  "DELAYED",
  "RETRYING",
  "COMPLETED",
  "DEAD",
  "CANCEL_REQUESTED",
  "CANCELLED",
];
const waiting = ["WAITING", "DELAYED", "RETRYING"];
const priorities = ["Critical", "High", "Normal", "Low", "Background"];
export const iso = (v: string) => (v ? new Date(v).toISOString() : undefined);
export function fields(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<
    string,
    string
  >;
}
export function JobForm({
  schedule = false,
  onSave,
}: {
  schedule?: boolean;
  onSave?: (data: Record<string, unknown>) => void;
}) {
  const queues = useQueues().filter((q) => !q.archived);
  const [name, handler] = useState("process-data"),
    [busy, wait] = useState(false),
    [key] = useState(crypto.randomUUID());
  const [payload, edit] = useState(JSON.stringify(demos[name], null, 2));
  if (!queues.length)
    return (
      <Link
        className="btn"
        onClick={() => set({ dialog: "Create queue" })}
        to="/queues"
      >
        Create a queue first
      </Link>
    );
  function submit(e: FormEvent<HTMLFormElement>) {
    const f = fields(e);
    try {
      const data = {
        queue: f.queue,
        name,
        payload: z.record(z.string(), z.json()).parse(JSON.parse(payload)),
      };
      if (onSave) return onSave(data);
      wait(true);
      void act(
        "/jobs",
        {
          ...data,
          priority: +f.priority || undefined,
          maxAttempts: +f.maxAttempts || undefined,
          timeout: +f.timeout || undefined,
          scheduledAt: iso(f.scheduledAt),
          delay: +f.delay || undefined,
          backoff: f.type ? { type: f.type, delay: +f.backoff } : undefined,
          idempotencyKey: f.key || key,
          tags: ["demo"],
        },
        "POST",
        "Job submitted",
      ).finally(() => wait(false));
    } catch {
      notify("Provide a valid JSON object");
    }
  }
  return (
    <form onSubmit={submit}>
      <div className="grid2">
        <label>
          Queue
          <select name="queue">
            {queues.map((q) => (
              <option key={q.id}>{q.name}</option>
            ))}
          </select>
        </label>
        <label>
          Handler
          <select
            name="handler"
            value={name}
            onChange={(e) => {
              handler(e.target.value);
              edit(JSON.stringify(demos[e.target.value], null, 2));
            }}
          >
            {Object.keys(demos).map((h) => (
              <option key={h}>{h}</option>
            ))}
          </select>
        </label>
      </div>
      <label>
        JSON payload
        <Textarea
          rows={5}
          value={payload}
          onChange={(e) => edit(e.target.value)}
        />
      </label>
      {!schedule && (
        <>
          <div className="grid2">
            <label>
              Priority
              <select name="priority">
                <option value="">Queue default</option>
                {priorities.map((p, i) => (
                  <option key={p} value={i + 1}>
                    {p}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Max attempts
              <input
                type="number"
                placeholder="Queue default"
                name="maxAttempts"
                min={1}
                max={100}
              />
            </label>
            <label>
              Delay (ms)
              <input
                type="number"
                min="0"
                name="delay"
                placeholder="Immediate"
              />
            </label>
            <label>
              Run at (local)
              <input type="datetime-local" name="scheduledAt" />
            </label>
          </div>
          <details>
            <summary>Retry, timeout and idempotency</summary>
            <div className="grid2">
              <label>
                Strategy
                <select name="type">
                  <option value="">Default</option>
                  {["fixed", "linear", "exponential", "jitter"].map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
              <label>
                Base delay (ms)
                <input name="backoff" type="number" defaultValue={1000} />
              </label>
              <label>
                Timeout (ms)
                <input name="timeout" type="number" />
              </label>
              <label>
                Idempotency key
                <input name="key" placeholder="Auto-generated" />
              </label>
            </div>
          </details>
        </>
      )}
      <button disabled={busy} className="primary">
        {schedule ? "Continue to timing" : "Submit job"}
      </button>
    </form>
  );
}
export function JobTable({
  jobs,
  compact = false,
  selected = [],
  select,
}: {
  jobs: Job[];
  compact?: boolean;
  selected?: string[];
  select?: (ids: string[]) => void;
}) {
  if (!jobs.length)
    return (
      <div className="empty">
        <PackageOpen />
        No jobs to display
      </div>
    );
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            {select && (
              <th>
                <input
                  aria-label="Select all"
                  type="checkbox"
                  checked={jobs.every((j) => selected.includes(j.id))}
                  onChange={(e) =>
                    select(e.target.checked ? jobs.map((j) => j.id) : [])
                  }
                />
              </th>
            )}
            <th>Job name</th>
            <th>Job ID</th>
            <th>Queue</th>
            <th>Status</th>
            {!compact && (
              <>
                <th>Priority</th>
                <th>Progress</th>
                <th>Attempts</th>
                <th>Worker</th>
              </>
            )}
            <th>Duration</th>
            <th>Created</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {jobs.map((j) => (
            <tr key={j.id} onClick={() => set({ dialog: j.id })}>
              {select && (
                <td onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={selected.includes(j.id)}
                    aria-label={"Select " + j.id}
                    onChange={(e) =>
                      select(
                        e.target.checked
                          ? [...selected, j.id]
                          : selected.filter((x) => x !== j.id),
                      )
                    }
                  />
                </td>
              )}
              <td>
                <button className="plain">{j.name}</button>
              </td>
              <td>
                <code>{short(j.id)}</code>
              </td>
              <td>{j.queue.name}</td>
              <td>
                <Badge value={j.status} />
              </td>
              {!compact && (
                <>
                  <td>{priorities[j.priority - 1]}</td>
                  <td>
                    <progress value={j.progress} max={100} /> {j.progress}%
                  </td>
                  <td>
                    {j.attemptsMade}/{j.maxAttempts}
                  </td>
                  <td>{short(j.workerId)}</td>
                </>
              )}
              <td>{ms(j.duration)}</td>
              <td title={stamp(j.createdAt)}>
                {new Date(j.createdAt).toLocaleTimeString()}
              </td>
              <td>
                <ChevronRight />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function Jobs({ dead = false }: { dead?: boolean }) {
  const queues = useQueues();
  const [filters, change] = useState<Record<string, string>>({}),
    [selected, select] = useState<string[]>([]),
    [pages, page] = useState<string[]>([]);
  const live = ui((s) => s.live);
  const path = (cursor?: string) =>
    (dead ? "/dead-letters" : "/jobs") +
    qs({ ...filters, from: iso(filters.from), to: iso(filters.to), cursor });
  const { data, error } = useData<Page>(path(pages.at(-1)), 4000);
  const input = (name: string) => ({
    value: filters[name] || "",
    onChange: (e: { target: { value: string } }) => {
      change({ ...filters, [name]: e.target.value });
      page([]);
      select([]);
    },
  });
  async function batch(action: string, all = false) {
    if (
      !confirm(
        action === "cancel"
          ? "Cancel selected jobs?"
          : "Create new jobs from " +
              (all ? "all matching dead letters" : "selected failures") +
              "? External side effects may repeat.",
      )
    )
      return;
    const batchId = crypto.randomUUID();
    let cursor: string | undefined;
    try {
      do {
        const items = all ? await request<Page>(path(cursor)) : undefined;
        const ids = items ? items.items.map((j) => j.id) : selected;
        if (action === "replay" && ids.length)
          await request("/dead-letters/replay-bulk", "POST", { ids }, batchId);
        else
          for (const id of ids)
            await request(
              "/jobs/" + id + "/" + action,
              "POST",
              {},
              batchId + ":" + id,
            );
        cursor = items?.next ?? undefined;
      } while (cursor);
      notify("Batch completed");
    } catch (e) {
      notify("Batch stopped: " + e);
    } finally {
      select([]);
      void client.invalidateQueries();
    }
  }
  return (
    <section className="panel stack">
      <div className="row wrap">
        <div className="field">
          <Search />
          <input
            aria-label="Search jobs"
            placeholder="Search ID or job name"
            {...input("q")}
          />
        </div>
        {!dead && (
          <select aria-label="Status" {...input("status")}>
            <option value="">All statuses</option>
            {states.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        )}
        <select aria-label="Queue" {...input("queue")}>
          <option value="">All queues</option>
          {queues.map((q) => (
            <option key={q.id}>{q.name}</option>
          ))}
        </select>
        <select aria-label="Priority" {...input("priority")}>
          <option value="">All priorities</option>
          {priorities.map((v, i) => (
            <option value={i + 1} key={v}>
              {v}
            </option>
          ))}
        </select>
        <button onClick={() => set({ live: !live })}>
          {live ? <Pause /> : <Play />}
          {live ? "Pause updates" : "Resume updates"}
        </button>
        <button onClick={() => download(JSON.stringify(data?.items, null, 2))}>
          <Download />
          Export page
        </button>
      </div>
      <details>
        <summary>Worker, dates and sorting</summary>
        <div className="row wrap">
          <input placeholder="Worker ID" {...input("worker")} />
          <label>
            From
            <input type="datetime-local" {...input("from")} />
          </label>
          <label>
            To
            <input type="datetime-local" {...input("to")} />
          </label>
          <select aria-label="Sort" {...input("sort")}>
            {["seq", "createdAt", "priority", "duration"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <select aria-label="Direction" {...input("direction")}>
            <option>desc</option>
            <option>asc</option>
          </select>
        </div>
      </details>
      <div className="row wrap">
        {!!selected.length && (
          <>
            {selected.length} selected{" "}
            <button onClick={() => batch(dead ? "replay" : "retry")}>
              Retry selected failures
            </button>
            {!dead && (
              <button onClick={() => batch("cancel")}>Cancel selected</button>
            )}
          </>
        )}
        {dead && (
          <button onClick={() => batch("replay", true)}>
            <RefreshCw />
            Replay all matching
          </button>
        )}
      </div>
      {!data ? (
        <Loading error={error} />
      ) : (
        <JobTable jobs={data.items} selected={selected} select={select} />
      )}
      <div className="bar">
        <button
          disabled={!pages.length}
          onClick={() => {
            page(pages.slice(0, -1));
            select([]);
          }}
        >
          Previous
        </button>
        Page {pages.length + 1}
        <button
          disabled={!data?.next}
          onClick={() => {
            page([...pages, data!.next!]);
            select([]);
          }}
        >
          Next
        </button>
      </div>
    </section>
  );
}
function History({ path }: { path: string }) {
  const { data, error } =
    useData<
      {
        createdAt: string;
        startedAt: string;
        status: string;
        reason?: string;
        error?: string;
        duration?: number;
        workerId?: string;
        actor?: string;
      }[]
    >(path);
  if (!data) return <Loading error={error} />;
  return (
    <div className="stack">
      {data.map((r, i) => (
        <div key={i} className="line wrap">
          <Badge value={r.status} />
          {r.reason || r.error || ms(r.duration!)}
          <code>{short(r.workerId ?? r.actor)}</code>
          <small>{stamp(r.createdAt || r.startedAt)}</small>
        </div>
      ))}
      {!data.length && "No attempts yet"}
    </div>
  );
}
export function JobDetail({ id }: { id: string }) {
  const path = "/jobs/" + id;
  const { data: j, error } = useData<Job>(path, 2500);
  const [edit, change] = useState<string>(),
    [key] = useState(crypto.randomUUID());
  if (!j) return <Loading error={error} />;
  const replay = async () => {
    if (!confirm("Replay as a new job? This can repeat side effects.")) return;
    try {
      const job = await request<Job>(
        path + "/replay",
        "POST",
        { payload: edit ? JSON.parse(edit) : j.payload },
        key,
      );
      set({ dialog: job.id });
      void client.invalidateQueries();
    } catch (e) {
      notify(String(e));
    }
  };
  return (
    <div className="stack">
      <div className="bar">
        <h3>{j.name}</h3>
        <Badge value={j.status} />
      </div>
      <code>{id}</code>
      <progress value={j.progress} max="100" />
      <Tabs
        items={[
          "Overview",
          "Payload",
          "Result",
          "Execution logs",
          "Attempts",
          "Timeline",
          "Metadata",
        ]}
      >
        {(n) =>
          n === 0 ? (
            <>
              <div className="grid2">
                {Object.entries({
                  Queue: j.queue.name,
                  Attempts: j.attemptsMade + " / " + j.maxAttempts,
                  Duration: ms(j.duration),
                  Worker: short(j.workerId),
                  Scheduled: stamp(j.scheduledAt),
                  Finished: stamp(j.completedAt),
                  Priority: priorities[j.priority - 1],
                  Timeout: ms(j.timeout),
                }).map(([k, v]) => (
                  <div key={k}>
                    <small>{k}</small>
                    <p>{v}</p>
                  </div>
                ))}
              </div>
              {j.error && (
                <p role="alert">
                  {j.error} · {j.dead?.reason}
                </p>
              )}
              {j.dead?.stack && <Code value={j.dead.stack} />}
              {j.replayOf && (
                <button onClick={() => set({ dialog: j.replayOf })}>
                  Inspect original failure
                </button>
              )}
            </>
          ) : n === 1 ? (
            <Code value={j.payload} />
          ) : n === 2 ? (
            <>
              {typeof j.result === "object" &&
                j.result &&
                "csv" in j.result && (
                  <button
                    onClick={() =>
                      download(
                        String((j.result as { csv: string }).csv),
                        "report.csv",
                      )
                    }
                  >
                    Download report
                  </button>
                )}
              {typeof j.result === "object" &&
                j.result &&
                "png" in j.result && (
                  <a
                    download="image.png"
                    href={"data:image/png;base64," + j.result.png}
                  >
                    Download PNG
                  </a>
                )}
              <Code value={j.result} />
            </>
          ) : n === 3 ? (
            <Logs id={id} />
          ) : n < 6 ? (
            <History path={path + (n === 4 ? "/attempts" : "/history")} />
          ) : (
            <Code
              value={{
                metadata: j.metadata,
                tags: j.tags,
                traceId: j.traceId,
                worker: j.workerId,
                backoff: j.backoff,
              }}
            />
          )
        }
      </Tabs>
      {waiting.includes(j.status) && (
        <div className="row wrap">
          <select
            aria-label="Change priority"
            value={j.priority}
            onChange={(e) =>
              act(path + "/priority", { priority: +e.target.value }, "PATCH")
            }
          >
            {priorities.map((p, i) => (
              <option key={p} value={i + 1}>
                {p}
              </option>
            ))}
          </select>
          <form
            className="row"
            onSubmit={(e) =>
              act(
                path + "/reschedule",
                { scheduledAt: iso(fields(e).at) },
                "PATCH",
              )
            }
          >
            <input type="datetime-local" required name="at" />
            <button>Reschedule</button>
          </form>
        </div>
      )}
      {[...waiting, "ACTIVE"].includes(j.status) && (
        <button
          className="danger"
          onClick={() => {
            const reason = prompt(
              "Reason for cancellation",
              "Cancelled from dashboard",
            );
            if (reason !== null)
              void act(
                path + "/cancel",
                { reason: reason || "Cancelled from dashboard" },
                "POST",
                "Cancellation requested",
              );
          }}
        >
          Cancel job
        </button>
      )}
      {j.status === "DEAD" && (
        <>
          <details>
            <summary>Edit payload before replay</summary>
            <Textarea
              value={edit ?? JSON.stringify(j.payload, null, 2)}
              onChange={(e) => change(e.target.value)}
            />
          </details>
          <button className="primary" onClick={replay}>
            Replay job
          </button>
          <button
            className="danger"
            onClick={() =>
              confirm("Delete this expired job?") && act(path, {}, "DELETE")
            }
          >
            Delete after retention
          </button>
        </>
      )}
    </div>
  );
}
type Log = {
  id: number;
  createdAt: string;
  level: string;
  message: string;
  metadata: unknown;
  workerId: string;
  jobId: string;
  job: { traceId: string; queue: { name: string } };
};
export function Logs({ id }: { id?: string }) {
  const [q, search] = useState(""),
    [level, filter] = useState(""),
    [cursor, page] = useState(""),
    [scroll, auto] = useState(true),
    [queue, scope] = useState("");
  const queues = useQueues();
  const live = ui((s) => s.live),
    ref = useRef<HTMLDivElement>(null);
  const { data, error } = useData<Log[]>(
    (id ? "/jobs/" + id : "") + "/logs" + qs({ q, level, cursor, queue }),
    3000,
  );
  useEffect(() => {
    if (scroll && ref.current) ref.current.scrollTop = 0;
  }, [data, scroll]);
  return (
    <div className="panel stack">
      <div className="row wrap">
        <input
          placeholder="Search logs"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
        <select
          aria-label="Level"
          value={level}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="">All levels</option>
          {["DEBUG", "INFO", "WARN", "ERROR", "FATAL"].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <select
          aria-label="Log queue"
          value={queue}
          onChange={(e) => scope(e.target.value)}
        >
          <option value="">All queues</option>
          {queues.map((x) => (
            <option key={x.id}>{x.name}</option>
          ))}
        </select>
        <button onClick={() => set({ live: !live })}>
          {live ? "Pause" : "Resume"}
        </button>
        <button onClick={() => auto(!scroll)}>
          Auto-scroll {scroll ? "on" : "off"}
        </button>
        <button
          title="Export logs"
          onClick={() => download(JSON.stringify(data))}
        >
          <Download />
        </button>
      </div>
      <div className="log" ref={ref}>
        {!data ? (
          <Loading error={error} />
        ) : data.length ? (
          data.map((l) => (
            <details key={l.id}>
              <summary>
                <code>
                  {stamp(l.createdAt)} · {l.job.queue.name} · {short(l.jobId)}
                </code>{" "}
                <Badge value={l.level} /> {l.message}
              </summary>
              <Code value={l} />
            </details>
          ))
        ) : (
          "No matching entries"
        )}
      </div>
      <div className="bar">
        <button onClick={() => page("")}>Latest</button>
        <button
          disabled={data?.length !== 100}
          onClick={() => page(String(data!.at(-1)!.id))}
        >
          Older
        </button>
      </div>
    </div>
  );
}
