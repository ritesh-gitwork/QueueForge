import "@fontsource-variable/inter";
import "@fontsource/jetbrains-mono/latin-400.css";
import "../src/style.css";
import "./demo.css";
import { useState, useSyncExternalStore, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  ArrowUpRight,
  CheckCheck,
  CircleAlert,
  Cpu,
  Github,
  Layers3,
  Moon,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sun,
  X,
} from "lucide-react";
import { Card } from "../src/components/ui/card";
import { Badge, Modal, Tabs, Code, ui, ms } from "../src/lib";
import logo from "../public/forge.svg?inline";
import handlers, { names, type Handler } from "./handlers";
import { DemoQueue, terminal, type Job } from "./queue";

const github = "https://github.com/ritesh-gitwork/QueueForge";
const queue = new DemoQueue();
const priorities = ["Critical", "High", "Normal", "Low", "Background"];
const time = (n: number) => new Date(n).toLocaleTimeString();
queue.examples();

function CreateJob({
  original,
  done,
}: {
  original?: Job;
  done: (job: Job) => void;
}) {
  const [name, select] = useState<Handler>(original?.name ?? "process-data");
  const [error, fail] = useState("");
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    try {
      const payload = JSON.parse(String(fields.get("payload")));
      const check = handlers[name].schema.safeParse(payload);
      if (!check.success)
        return fail(
          check.error.issues
            .map((i) => [...i.path, i.message].join(" "))
            .join(", "),
        );
      done(
        queue.add(
          {
            name,
            payload: check.data,
            priority: Number(fields.get("priority")),
            delay: Number(fields.get("delay")) * 1000,
            maxAttempts: Number(fields.get("attempts")),
          },
          original?.id,
        ),
      );
    } catch {
      fail("Check the JSON syntax in your payload.");
    }
  }
  return (
    <form onSubmit={submit}>
      <label>
        Handler
        <select
          value={name}
          onChange={(e) => {
            select(e.target.value as Handler);
            fail("");
          }}
          disabled={!!original}
        >
          {names.map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      <p>{handlers[name].description}</p>
      <label>
        JSON payload
        <textarea
          name="payload"
          key={name}
          rows={5}
          required
          maxLength={10000}
          defaultValue={JSON.stringify(
            original?.payload ?? handlers[name].example,
            null,
            2,
          )}
        />
      </label>
      <label>
        Priority
        <select name="priority" defaultValue={original?.priority ?? 3}>
          {priorities.map((p, i) => (
            <option key={p} value={i + 1}>
              {p}
            </option>
          ))}
        </select>
      </label>
      <div className="grid2">
        <label>
          Delay in seconds
          <input
            type="number"
            name="delay"
            min="0"
            max="300"
            step="0.1"
            required
            defaultValue={0}
          />
        </label>
        <label>
          Max attempts
          <input
            type="number"
            name="attempts"
            min="1"
            max="5"
            required
            defaultValue={original?.maxAttempts ?? 3}
          />
        </label>
      </div>
      {error && <p role="alert">{error}</p>}
      <button className="primary">
        {original ? "Submit replay" : "Submit job"}
      </button>
    </form>
  );
}

function Detail({ job, replay }: { job: Job; replay: () => void }) {
  return (
    <div className="stack">
      <div className="bar">
        <h2>{job.name}</h2>
        <Badge value={job.status} />
      </div>
      <code>{job.id}</code>
      <progress value={job.progress} max={100} aria-label="Progress" />
      <div className="bar">
        <p>
          {priorities[job.priority - 1]} priority · {job.attempts}/
          {job.maxAttempts} attempts
        </p>
        <code>{job.worker}</code>
      </div>
      <Tabs items={["Timeline", "Payload", "Result"]}>
        {(n) =>
          n === 0 ? (
            <div>
              {job.history.map((h, i) => (
                <div key={i} className="line wrap">
                  <code>{time(h.at)}</code>
                  <Badge value={h.status} />
                  {h.message}
                </div>
              ))}
            </div>
          ) : n === 1 ? (
            <Code value={job.payload} />
          ) : job.result !== undefined ? (
            <Code value={job.result} />
          ) : (
            <p>No result yet. Check the timeline for details.</p>
          )
        }
      </Tabs>
      {terminal(job) ? (
        <button className="primary" onClick={replay}>
          <RotateCcw />
          Replay job
        </button>
      ) : (
        <button className="danger" onClick={() => queue.cancel(job)}>
          <X />
          Cancel job
        </button>
      )}
    </div>
  );
}

type View = { kind: "create"; original?: Job } | { kind: "inspect"; job: Job };
function App() {
  useSyncExternalStore(queue.subscribe, queue.snapshot);
  const [view, show] = useState<View>();
  const [light, theme] = useState(false);
  const [filter, select] = useState("All jobs");
  const toast = ui((s) => s.toast);
  const inspect = (job: Job) => show({ kind: "inspect", job });
  const all = queue.jobs;
  const active = all.filter((j) => j.status === "ACTIVE").length;
  const done = all.filter((j) => j.status === "COMPLETED").length;
  const dead = all.filter((j) => j.status === "DEAD").length;
  const pending = all.filter(
    (j) => !terminal(j) && j.status !== "ACTIVE",
  ).length;
  const cards = [
    ["Total jobs", all.length, Layers3, "var(--accent)", pending + " pending"],
    [
      "Active jobs",
      active,
      Activity,
      "var(--blue)",
      queue.slots.length + " worker slots",
    ],
    [
      "Completed",
      done,
      CheckCheck,
      "var(--green)",
      done + dead
        ? Math.round((100 * done) / (done + dead)) + "% success rate"
        : "No outcomes yet",
    ],
    [
      "Dead letters",
      dead,
      CircleAlert,
      "var(--red)",
      all.filter((j) => j.attempts > 1).length + " retried",
    ],
  ] as const;
  const jobs = [...all]
    .reverse()
    .filter(
      (j) =>
        filter === "All jobs" ||
        (filter === "In progress" && !terminal(j)) ||
        (filter === "Dead letters" && j.status === "DEAD") ||
        (filter === "Completed" && j.status === "COMPLETED"),
    );
  const latest = all
    .flatMap((j) => j.history.map((h) => ({ j, h })))
    .reverse()
    .sort((a, b) => b.h.at - a.h.at)
    .slice(0, 6);
  return (
    <>
      <header>
        <div className="demo-bar bar">
          <div className="brand">
            <img src={logo} alt="" />
            QueueForge <span>Browser demo</span>
          </div>
          <div className="row">
            <button
              aria-label="Switch theme"
              onClick={() => {
                document.documentElement.classList.toggle("light");
                theme(!light);
              }}
            >
              {light ? <Moon /> : <Sun />}
            </button>
            <a href={github} target="_blank" rel="noreferrer">
              <Github /> GitHub <ArrowUpRight />
            </a>
          </div>
        </div>
      </header>
      <main className="stack">
        <div className="bar wrap intro">
          <div>
            <h1>Queue dashboard</h1>
            <p>
              Jobs run in this tab using Web Workers. Reload to start fresh.
            </p>
          </div>
          <div className="row">
            <button onClick={() => queue.toggle()}>
              {queue.paused ? <Play /> : <Pause />}
              {queue.paused ? "Resume queue" : "Pause queue"}
            </button>
            <button
              className="primary"
              onClick={() => show({ kind: "create" })}
            >
              <Plus />
              Create job
            </button>
          </div>
        </div>
        <div className="metrics">
          {cards.map(([title, count, Icon, color, caption]) => (
            <Card key={title} className="metric">
              <div className="row">
                <span
                  style={{
                    color,
                    background:
                      "color-mix(in srgb, currentColor 12%, transparent)",
                  }}
                >
                  <Icon />
                </span>
                {title}
              </div>
              <strong>{count}</strong>
              <small>{caption}</small>
            </Card>
          ))}
        </div>
        <div className="demo-layout">
          <div className="stack">
            <Card className="job-panel">
              <div className="bar">
                <h2>
                  Jobs <Badge value={queue.paused ? "PAUSED" : "ONLINE"} />
                </h2>
                <select
                  aria-label="Filter jobs"
                  value={filter}
                  onChange={(e) => select(e.target.value)}
                >
                  {["All jobs", "In progress", "Completed", "Dead letters"].map(
                    (v) => (
                      <option key={v}>{v}</option>
                    ),
                  )}
                </select>
              </div>
              {queue.paused && (
                <p role="status">New work will wait. Active jobs can finish.</p>
              )}
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      {[
                        "Job",
                        "Status",
                        "Priority",
                        "Attempts",
                        "Duration",
                      ].map((t) => (
                        <th key={t}>{t}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {jobs.map((j) => (
                      <tr key={j.id} onClick={() => inspect(j)}>
                        <td>
                          <button className="plain">{j.name}</button>
                          <code>{j.id.slice(0, 8)}</code>
                        </td>
                        <td>
                          <Badge value={j.status} />
                          {j.status === "ACTIVE" && (
                            <progress
                              value={j.progress}
                              max={100}
                              aria-label={j.name + " progress"}
                            />
                          )}
                        </td>
                        <td>{priorities[j.priority - 1]}</td>
                        <td>
                          {j.attempts} / {j.maxAttempts}
                        </td>
                        <td>{j.duration == null ? "—" : ms(j.duration)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!jobs.length && (
                <div className="empty">No jobs in this view</div>
              )}
              <div className="bar wrap actions">
                <button
                  onClick={() => {
                    select("All jobs");
                    queue.examples();
                  }}
                >
                  <Play />
                  Run sample batch
                </button>
                <button
                  className="plain"
                  disabled={!all.length}
                  onClick={() => {
                    if (
                      confirm("Stop running jobs and clear this tab’s history?")
                    ) {
                      select("All jobs");
                      queue.reset();
                    }
                  }}
                >
                  Clear jobs
                </button>
              </div>
            </Card>
            <p>
              Open any job to inspect its payload, results and retry history.
              Try pausing the queue and submitting jobs at different priorities.
            </p>
          </div>
          <div className="stack">
            <Card>
              <div className="bar">
                <h2>Workers</h2>
                <Cpu />
              </div>
              {queue.slots.map((slot) => (
                <div className="line bar" key={slot.name}>
                  <div>
                    <code>{slot.name}</code>
                    {slot.job && (
                      <p>
                        {slot.job.name} · {slot.job.progress}%
                      </p>
                    )}
                  </div>
                  <Badge value={slot.job ? "BUSY" : "IDLE"} />
                </div>
              ))}
            </Card>
            <Card className="activity">
              <div className="bar">
                <h2>Recent activity</h2>
                <Activity />
              </div>
              {latest.map(({ j, h }, i) => (
                <button key={i} onClick={() => inspect(j)}>
                  <i className={h.status} />
                  <span>
                    {j.name}
                    <small>{h.message}</small>
                  </span>
                  <code>{time(h.at)}</code>
                </button>
              ))}
              {!latest.length && <p>Submit a job to see activity.</p>}
            </Card>
          </div>
        </div>
        <footer className="bar wrap">
          <span>Browser-only demo · Data stays in this tab</span>
          <a href={github + "#run-the-stack"} target="_blank" rel="noreferrer">
            Run the full PostgreSQL and Redis stack <ArrowUpRight />
          </a>
        </footer>
      </main>
      {view && (
        <Modal
          title={
            view.kind === "inspect"
              ? "Job details"
              : view.original
                ? "Replay job"
                : "Create job"
          }
          close={() => show(undefined)}
        >
          {view.kind === "inspect" ? (
            <Detail
              job={view.job}
              replay={() => show({ kind: "create", original: view.job })}
            />
          ) : (
            <CreateJob
              original={view.original}
              done={(job) => {
                select("All jobs");
                inspect(job);
              }}
            />
          )}
        </Modal>
      )}
      {toast && (
        <div role="status" className="toast">
          {toast}
        </div>
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
