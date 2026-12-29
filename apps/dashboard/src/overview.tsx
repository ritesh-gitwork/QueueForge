import { Card } from "./components/ui/card";
import {
  Activity,
  CheckCheck,
  CircleAlert,
  Clock3,
  Layers3,
  ArrowUpRight,
  Server,
  Timer,
  TrendingUp,
  CalendarDays,
} from "lucide-react";
import {
  AreaChart,
  Area,
  CartesianGrid,
  XAxis,
  YAxis,
  ResponsiveContainer,
  Tooltip,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import { Link } from "react-router-dom";
import { createPortal } from "react-dom";
import { useState, useEffect } from "react";
import {
  useData,
  fmt,
  ms,
  percent,
  Loading,
  qs,
  type Stats,
  type Page,
  type Worker,
  type Schedule,
  Badge,
  short,
  stamp,
  useQueues,
} from "./lib";
import { JobTable } from "./jobs";
const colors = [
  "#9874ff",
  "#36ce9c",
  "#fa7284",
  "#e9af51",
  "#5fa6ff",
  "#8c92a2",
  "#cb77e9",
  "#45c5da",
];
const tooltip = {
  background: "var(--panel)",
  border: "1px solid var(--border)",
  borderRadius: "9px",
  fontSize: 12,
};
export function Chart({
  points,
  keys,
  x = "time",
  height = 226,
}: {
  points: object[];
  keys: string[];
  x?: string;
  height?: number;
}) {
  const id = x + keys.join("");
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart
        data={points}
        margin={{ top: 10, right: 14, bottom: 0, left: -24 }}
      >
        <defs>
          {keys.map((k, i) => (
            <linearGradient key={k} id={id + k} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={colors[i * 2]} stopOpacity={0.3} />
              <stop offset="100%" stopColor={colors[i * 2]} stopOpacity={0} />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid
          vertical={false}
          stroke="var(--border)"
          strokeDasharray="4 4"
        />
        <XAxis
          dataKey={x}
          tickFormatter={(v) =>
            new Date(v).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })
          }
          tickLine={false}
          axisLine={false}
          minTickGap={35}
          fontSize={11}
          dy={8}
        />
        <YAxis
          axisLine={false}
          tickLine={false}
          fontSize={11}
          allowDecimals={false}
        />
        <Tooltip
          contentStyle={tooltip}
          labelFormatter={(v) =>
            new Date(v as string | number).toLocaleString()
          }
        />
        {keys.map((k, i) => (
          <Area
            key={k}
            type="monotone"
            name={k}
            dataKey={k}
            stroke={colors[i * 2]}
            strokeWidth={2.2}
            fill={"url(#" + id + k + ")"}
            isAnimationActive={false}
          />
        ))}
      </AreaChart>
    </ResponsiveContainer>
  );
}
function Panel({
  name,
  to,
  children,
}: {
  name: string;
  to?: string;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <div className="bar">
        <h2>{name}</h2>
        {to && (
          <Link to={to}>
            View all <ArrowUpRight />
          </Link>
        )}
      </div>
      {children}
    </Card>
  );
}
export function Overview({ analytics }: { analytics: boolean }) {
  const [minutes, period] = useState(1440),
    [from, start] = useState(""),
    [to, end] = useState(""),
    [now, time] = useState(Date.now);
  const [controls, mount] = useState<HTMLElement | null>(null);
  useEffect(() => {
    mount(document.getElementById("controls"));
    const i = setInterval(() => time(Date.now()), 30000);
    return () => clearInterval(i);
  }, []);
  const range = qs({
    from: (!minutes && from
      ? new Date(from)
      : new Date(now - (minutes || 1440) * 60000)
    ).toISOString(),
    to: !minutes && to ? new Date(to).toISOString() : undefined,
  });
  const { data: s, error } = useData<Stats>("/analytics/overview" + range);
  const recent = useData<Page>("/jobs?limit=6"),
    workers = useData<Worker[]>("/workers"),
    schedules = useData<Schedule[]>("/schedules"),
    queues = useQueues();
  const failed = useData<Page>("/dead-letters?limit=3"),
    health = useData<{ redis: string; postgres: string }>("/ready");
  const entries = s
    ? Object.entries(
        s.queues.reduce<Record<string, number>>((a, r) => {
          a[r.status] = (a[r.status] ?? 0) + r.count;
          return a;
        }, {}),
      )
        .sort((a, b) => b[1] - a[1])
        .map(([name, value]) => ({ name, value }))
    : [];
  const metrics = s
    ? ([
        ["Total jobs", s.total, Layers3, colors[0]],
        ["Active jobs", s.active, Activity, colors[4]],
        ["Completed", s.completed, CheckCheck, colors[1]],
        ["Failed", s.dead, CircleAlert, colors[2]],
        ["Waiting", s.waiting, Clock3, colors[3]],
        ["Online workers", s.online, Server, colors[0]],
        ["Throughput", fmt(s.perMinute, 2) + " / min", TrendingUp, colors[4]],
        [
          "Success rate",
          s.completed + s.dead ? percent(s.successRate) : "—",
          Timer,
          colors[1],
        ],
      ] as const)
    : [];
  return (
    <div className="stack">
      {controls &&
        createPortal(
          <div className="picker range">
            <CalendarDays />
            {
              (
                {
                  15: "Last 15 minutes",
                  60: "Last hour",
                  1440: "Last 24 hours",
                  10080: "Last 7 days",
                  43200: "Last 30 days",
                  0: "Custom range",
                } as Record<number, string>
              )[minutes]
            }{" "}
            ⌄
            <select
              aria-label="Time range"
              value={minutes}
              onChange={(e) => period(+e.target.value)}
            >
              {[15, 60, 1440, 10080, 43200, 0].map((v, i) => (
                <option key={v} value={v}>
                  {
                    [
                      "Last 15 minutes",
                      "Last hour",
                      "Last 24 hours",
                      "Last 7 days",
                      "Last 30 days",
                      "Custom range",
                    ][i]
                  }
                </option>
              ))}
            </select>
          </div>,
          controls,
        )}
      {!minutes && (
        <div className="row">
          <label>
            From
            <input
              type="datetime-local"
              onChange={(e) => start(e.target.value)}
            />
          </label>
          <label>
            To
            <input
              type="datetime-local"
              onChange={(e) => end(e.target.value)}
            />
          </label>
        </div>
      )}
      {!s ? (
        <Loading error={error} />
      ) : (
        <>
          <div className="metrics">
            {metrics.slice(0, 4).map(([label, value, Icon, color], i) => {
              const [sub, n] = metrics[i + 4];
              return (
                <Card className="metric" key={label}>
                  <div className="row">
                    <span style={{ color, background: color + "18" }}>
                      <Icon />
                    </span>
                    {label}
                  </div>
                  <strong>{value.toLocaleString()}</strong>
                  <div className="bar">
                    <small>{sub}</small>
                    <b>{n}</b>
                  </div>
                </Card>
              );
            })}
          </div>
          <div className="split">
            <Card>
              <div className="bar">
                <h2>Job throughput</h2>
                <small className="row">
                  <i style={{ background: colors[0] }} />
                  Completed <i style={{ background: colors[2] }} />
                  Failed
                </small>
              </div>
              <Chart points={s.points} keys={["completed", "failed"]} />
            </Card>
            <Panel name="Job distribution">
              {entries.length ? (
                <div className="distribution">
                  <div className="donut">
                    <PieChart width={162} height={162}>
                      <Pie
                        data={entries}
                        dataKey="value"
                        innerRadius={59}
                        outerRadius={76}
                        paddingAngle={2}
                        stroke="none"
                        isAnimationActive={false}
                      >
                        {entries.map((e, i) => (
                          <Cell key={e.name} fill={colors[i % 8]} />
                        ))}
                      </Pie>
                      <Tooltip contentStyle={tooltip} />
                    </PieChart>
                    <div>
                      <strong>{s.total}</strong>
                      <small>Total jobs</small>
                    </div>
                  </div>
                  <div className="stack">
                    {entries.map((e, i) => (
                      <div key={e.name} className="row">
                        <i style={{ background: colors[i % 8] }} />
                        {e.name.toLowerCase().replace("_", " ")}
                        <b>{e.value}</b>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="empty">No jobs in this range</div>
              )}
            </Panel>
          </div>
          <details className="panel" open={analytics}>
            <summary>Performance and utilization</summary>
            <div className="split equal">
              <Panel name="Successful vs failed attempts (%)">
                <Chart
                  points={s.points.map((r) => ({
                    ...r,
                    success:
                      r.completed + r.failed
                        ? (100 * r.completed) / (r.completed + r.failed)
                        : null,
                    failure:
                      r.completed + r.failed
                        ? (100 * r.failed) / (r.completed + r.failed)
                        : null,
                  }))}
                  keys={["success", "failure"]}
                />
              </Panel>
              <Panel name="Worker utilization (%)">
                <Chart
                  points={s.utilizationHistory}
                  keys={["utilization"]}
                  x="createdAt"
                />
              </Panel>
            </div>
            <>
              <div className="metrics">
                {Object.entries({
                  "Jobs / second": fmt(s.perSecond, 3),
                  Attempts: s.attempts ?? 0,
                  "Mean duration": ms(s.duration),
                  "Time to first claim": ms(s.wait),
                  "End to end": ms(s.endToEnd),
                  "Worker utilization": percent(s.utilization),
                  "Failure rate": percent(s.failureRate),
                  "Retry rate": percent(s.retryRate),
                  "Dead-letter rate": percent(s.deadRate),
                  "Scheduler lag": ms(s.schedulerLag * 1000),
                  P50: s.latency ? ms(s.latency[0]) : "—",
                  P95: s.latency ? ms(s.latency[1]) : "—",
                  P99: s.latency ? ms(s.latency[2]) : "—",
                }).map(([label, v]) => (
                  <Card key={label}>
                    <p>{label}</p>
                    <h2>{v}</h2>
                  </Card>
                ))}
              </div>
              <div className="split equal">
                <Panel name="Mean attempt latency (ms)">
                  <Chart points={s.points} keys={["latency"]} />
                </Panel>
                <Panel name="Queue depth and leased jobs">
                  <Chart
                    points={s.history}
                    keys={["depth", "active"]}
                    x="createdAt"
                  />
                </Panel>
              </div>
            </>
          </details>
          <Panel name="Recent jobs" to="/jobs">
            <JobTable jobs={recent.data?.items ?? []} compact />
          </Panel>
          <div className="split equal">
            <Panel name="Queue health" to="/queues">
              {queues.map((q) => (
                <div key={q.id} className="line">
                  <Layers3 />
                  {q.name}
                  <span className="grow" />
                  <small>
                    {s.queues.find(
                      (r) => r.queueId === q.id && r.status === "WAITING",
                    )?.count ?? 0}{" "}
                    waiting
                  </small>
                  <Badge
                    value={
                      q.archived ? "ARCHIVED" : q.paused ? "PAUSED" : "ONLINE"
                    }
                  />
                </div>
              ))}
              {!queues.length && (
                <Link to="/queues">Create your first queue →</Link>
              )}
            </Panel>
            <Panel name="Active workers" to="/workers">
              {workers.data
                ?.filter((w) => w.status !== "OFFLINE")
                .map((w) => (
                  <div className="line" key={w.id}>
                    <Server />
                    {short(w.id)} <span className="grow" />
                    {w.active} / {w.concurrency}
                    <Badge value={w.status} />
                  </div>
                ))}
              {!s.online && <p>No workers online</p>}
            </Panel>
            <Panel name="Recent failures" to="/dead-letter-queue">
              {failed.data?.items.map((j) => (
                <div className="line" key={j.id}>
                  {j.name}
                  <small>{j.error}</small>
                </div>
              ))}
              {!failed.data?.items.length && <p>No dead letters</p>}
            </Panel>
            <Panel name="Upcoming schedules" to="/schedules">
              {schedules.data
                ?.filter((j) => j.next && !j.paused)
                .slice(0, 4)
                .map((j) => (
                  <div className="line" key={j.id}>
                    {j.name}
                    <small>{stamp(j.next!)}</small>
                  </div>
                ))}
              {!schedules.data?.some((j) => j.next && !j.paused) && (
                <p>No upcoming runs</p>
              )}
            </Panel>
          </div>
          <div className="row">
            <HeartPulseIcon />{" "}
            <Link to="/system-health">
              {health.data
                ? "PostgreSQL and Redis online"
                : "Checking services"}
            </Link>
          </div>
        </>
      )}
    </div>
  );
}
function HeartPulseIcon() {
  return <Activity size={15} />;
}
