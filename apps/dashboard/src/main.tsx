import "@fontsource-variable/inter/index.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import "./style.css";
import { createRoot } from "react-dom/client";
import { useEffect, useState, type FormEvent } from "react";
import {
  BrowserRouter,
  NavLink,
  useNavigate,
  useLocation,
  Link,
} from "react-router-dom";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { io } from "socket.io-client";
import { z } from "zod";
import {
  PanelsTopLeft,
  Layers3,
  ListChecks,
  Server,
  CalendarClock,
  Inbox,
  ScrollText,
  ChartNoAxesCombined,
  HeartPulse,
  KeyRound,
  SquareTerminal,
  BookOpen,
  Braces,
  Users,
  ShieldCheck,
  Settings,
  PanelLeft,
  Search,
  Bell,
  Sun,
  Moon,
  ArrowRight,
  Plus,
  ChevronsUpDown,
  Box,
  Radio,
  LogOut,
} from "lucide-react";
import {
  client,
  request,
  ui,
  set,
  Modal,
  Loading,
  choose,
  logout,
  useData,
  demos,
  qs,
  type User,
  type Project,
  type Page,
} from "./lib";
import { Overview } from "./overview";
import { Jobs, JobForm, JobDetail, Logs } from "./jobs";
import {
  Queues,
  QueueForm,
  Workers,
  Schedules,
  ScheduleForm,
} from "./resources";
import { Tools } from "./tools";

const nav = [
  [
    "Workspace",
    [
      ["Overview", PanelsTopLeft],
      ["Queues", Layers3],
      ["Jobs", ListChecks],
      ["Workers", Server],
      ["Schedules", CalendarClock],
      ["Dead Letter Queue", Inbox],
    ],
  ],
  [
    "Observability",
    [
      ["Live Logs", ScrollText],
      ["Analytics", ChartNoAxesCombined],
      ["System Health", HeartPulse],
    ],
  ],
  [
    "Developers",
    [
      ["API Keys", KeyRound],
      ["API Playground", SquareTerminal],
      ["Documentation", BookOpen],
      ["SDK Integration", Braces],
    ],
  ],
  [
    "Management",
    [
      ["Team", Users],
      ["Audit Logs", ShieldCheck],
      ["Settings", Settings],
    ],
  ],
] as const;
const slug = (title: string) =>
  title === "Overview" ? "/" : "/" + title.toLowerCase().replaceAll(" ", "-");
function Brand() {
  return (
    <div className="brand">
      <img src="/forge.svg" alt="" />
      QueueForge
    </div>
  );
}
function Auth() {
  const [registering, mode] = useState(false),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  const { register, handleSubmit } = useForm<{
    email: string;
    password: string;
  }>();
  async function login(
    data: { email: string; password: string },
    demo = false,
  ) {
    wait(true);
    fail("");
    try {
      z.object({ email: z.email(), password: z.string().min(8) }).parse(data);
      await request(
        "/auth/" + (registering || demo ? "register" : "login"),
        "POST",
        data,
      );
      if (demo) {
        const p = await request<Project>("/projects", "POST", {
          name: "Demo workspace",
        });
        choose(p.id);
        const queues = ["default", "emails", "reports", "images", "webhooks"];
        await Promise.all(
          queues.map((name) => request("/queues", "POST", { name })),
        );
        await request("/jobs/bulk", "POST", {
          jobs: Object.entries(demos).map(([name, payload], i) => ({
            name,
            queue: queues[i] ?? "default",
            payload,
            tags: ["demo"],
          })),
        });
      }
      await client.invalidateQueries();
    } catch (e) {
      fail(
        e instanceof z.ZodError
          ? "Enter a valid email and at least 8 password characters."
          : String(e),
      );
    } finally {
      wait(false);
    }
  }
  return (
    <div className="auth">
      <section>
        <Brand />
        <form onSubmit={handleSubmit((data) => login(data))}>
          <h1>{registering ? "Create your account" : "Welcome back"}</h1>
          <p>
            {registering
              ? "Start building your first queue."
              : "Sign in to your QueueForge workspace."}
          </p>
          <label>
            Email address
            <input
              placeholder="you@company.com"
              type="email"
              required
              autoComplete="email"
              {...register("email")}
            />
          </label>
          <label>
            Password
            <input
              placeholder="At least 8 characters"
              type="password"
              required
              minLength={8}
              autoComplete={registering ? "new-password" : "current-password"}
              {...register("password")}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <button disabled={busy} className="primary">
            {registering ? "Create account" : "Sign in"} <ArrowRight />
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              login(
                {
                  email: crypto.randomUUID() + "@example.invalid",
                  password: crypto.randomUUID(),
                },
                true,
              )
            }
          >
            <Box />
            Explore live demo
          </button>
          <p>
            {registering ? "Already a member?" : "New to QueueForge?"}{" "}
            <button
              type="button"
              className="link"
              onClick={() => mode(!registering)}
            >
              {registering ? "Sign in" : "Create account"}
            </button>
          </p>
        </form>
        <small>QueueForge &nbsp; / &nbsp; Distributed job processing</small>
      </section>
      <aside className="art">
        <div className="pipe">
          {[0, 1, 2].map((i) => (
            <div key={i} style={{ top: i * 61 }}>
              <i />
              <i />
              <i />
              <i />
            </div>
          ))}
        </div>
        <h1>
          Ship background jobs
          <br />
          with confidence.
        </h1>
        <p>Schedule, inspect and recover jobs in real time.</p>
      </aside>
    </div>
  );
}
function ProjectForm() {
  const [err, fail] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      const p = await request<Project>(
        "/projects",
        "POST",
        Object.fromEntries(new FormData(e.currentTarget)),
      );
      client.setQueryData<Project[]>(["projects"], (rows = []) => [
        ...rows,
        { ...p, members: [{ role: "OWNER" }] },
      ]);
      choose(p.id);
    } catch (e) {
      fail(String(e));
    }
  }
  return (
    <form onSubmit={submit}>
      <label>
        Project name
        <input name="name" placeholder="My project" required />
      </label>
      <label>
        Environment
        <select name="environment">
          <option>Development</option>
          <option>Staging</option>
          <option>Production</option>
        </select>
      </label>
      {err && <p role="alert">{err}</p>}
      <button className="primary">
        <Plus /> Create project
      </button>
    </form>
  );
}
function SearchMenu() {
  const [q, change] = useState("");
  const { data } = useData<Page>("/jobs" + qs({ q, limit: "5" }));
  return (
    <div className="stack">
      <input
        placeholder="Search pages, jobs or IDs…"
        value={q}
        onChange={(e) => change(e.target.value)}
      />
      {nav.map(([section, links]) => (
        <div key={section} className="flex flex-wrap gap-2">
          {links
            .filter(([t]) => t.toLowerCase().includes(q.toLowerCase()))
            .map(([t, I]) => (
              <Link
                key={t}
                className="btn"
                to={slug(t)}
                onClick={() => set({ dialog: "" })}
              >
                <I />
                {t}
              </Link>
            ))}
        </div>
      ))}
      <h3>Jobs</h3>
      {data?.items.map((j) => (
        <button key={j.id} onClick={() => set({ dialog: j.id })}>
          {j.name} <code>{j.id.slice(0, 12)}</code>
        </button>
      ))}
    </div>
  );
}
function Shell({ user, projects }: { user: User; projects: Project[] }) {
  const { dialog, connected, project } = ui();
  const path = useLocation().pathname;
  const navigate = useNavigate();
  const [collapsed, collapse] = useState(false),
    [light, theme] = useState(localStorage.theme === "light");
  const p = projects.find((x) => x.id === project) ?? projects[0];
  const title =
    nav
      .flatMap(([, items]) => items.map((x) => x[0]))
      .find((t) => slug(t) === path) ?? "Overview";
  const { data: dead } = useData<Page>(
    "/dead-letters?limit=10",
    15000,
    !!project && !!p,
  );
  useEffect(() => {
    document.documentElement.classList.toggle("light", light);
    localStorage.theme = light ? "light" : "dark";
  }, [light]);
  useEffect(() => {
    if (p && p.id !== project) choose(p.id);
  }, [p, project]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        set({ dialog: "Search" });
      }
    };
    window.addEventListener("keydown", key);
    if (!project || !p) return () => window.removeEventListener("keydown", key);
    const socket = io({ auth: { projectId: project } });
    let timer: number | undefined;
    const invalidate = () => {
      if (ui.getState().live && !timer)
        timer = window.setTimeout(() => {
          timer = undefined;
          void client.invalidateQueries({
            predicate: (q) =>
              q.queryKey[0] === project && q.queryKey[1] !== "/projects",
          });
        }, 350);
    };
    socket
      .on("connect", () => {
        set({ connected: true });
        invalidate();
      })
      .on("disconnect", () => set({ connected: false }))
      .on("change", invalidate);
    const retry = window.setInterval(() => {
      if (!socket.connected) socket.connect();
    }, 5000);
    return () => {
      clearInterval(retry);
      clearTimeout(timer);
      socket.disconnect();
      window.removeEventListener("keydown", key);
    };
  }, [project, p?.id]);
  if (!p)
    return (
      <div className="center">
        <div className="panel stack">
          <Brand />
          <h1>Set up a project</h1>
          <ProjectForm />
          <button onClick={() => request("/auth/logout", "POST").then(logout)}>
            Sign out
          </button>
        </div>
      </div>
    );
  if (p.id !== project) return <Loading />;
  const job = title === "Jobs" || title === "Overview";
  const action = job
    ? "Create job"
    : title === "Queues"
      ? "Create queue"
      : title === "Schedules"
        ? "Create schedule"
        : "";
  return (
    <div className={"shell " + (collapsed ? "collapsed" : "")}>
      <aside className="sidebar">
        <Brand />
        <nav>
          {nav.map(([section, links]) => (
            <div key={section}>
              <small>{section}</small>
              {links.map(([label, Icon]) => (
                <NavLink
                  key={label}
                  title={label}
                  to={slug(label)}
                  onClick={() => {
                    collapse(false);
                    set({ filter: "" });
                  }}
                >
                  <Icon />
                  <span>{label}</span>
                  {label === "Dead Letter Queue" && !!dead?.items.length && (
                    <b>{dead.next ? "10+" : dead.items.length}</b>
                  )}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <button className="profile" onClick={() => navigate("/settings")}>
          <b className="avatar">{user.email.slice(0, 2)}</b>
          <span>
            {user.email.split("@")[0]}
            <small>{p.members[0].role.toLowerCase()}</small>
          </span>
          <ChevronsUpDown />
        </button>
      </aside>
      {collapsed && <div className="scrim" onClick={() => collapse(false)} />}
      <div className="body">
        <header>
          <button title="Toggle sidebar" onClick={() => collapse(!collapsed)}>
            <PanelLeft />
          </button>
          <span className="divider" />
          <div className="picker">
            <Box />
            <strong>{p.name}</strong>
            <ChevronsUpDown />
            <select
              aria-label="Project"
              value={project}
              onChange={(e) =>
                e.target.value === "+"
                  ? set({ dialog: "Create project" })
                  : choose(e.target.value)
              }
            >
              {projects.map((pr) => (
                <option key={pr.id} value={pr.id}>
                  {pr.name}
                </option>
              ))}
              <option value="+">+ Create project</option>
            </select>
          </div>
          <div className="picker env">
            <i />
            {p.environment}
            <select
              aria-label="Environment"
              value={p.environment}
              onChange={(e) => {
                const match = projects.find(
                  (x) => x.environment === e.target.value,
                );
                if (match) choose(match.id);
                else set({ dialog: "Create project" });
              }}
            >
              {["Development", "Staging", "Production"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </div>
          <div className="grow" />
          <button className="search" onClick={() => set({ dialog: "Search" })}>
            <Search />
            <span>Search…</span>
            <kbd>⌘ K</kbd>
          </button>
          <span className={"connection " + (connected ? "on" : "")}>
            <i />
            {connected ? "Live" : "Offline"}
          </span>
          <button title="Switch theme" onClick={() => theme(!light)}>
            {light ? <Moon /> : <Sun />}
          </button>
          <button
            title="Notifications"
            onClick={() => set({ dialog: "Notifications" })}
          >
            <Bell />
            {!!dead?.items.length && <i className="dot" />}
          </button>
          <button
            title="Sign out"
            onClick={() => request("/auth/logout", "POST").then(logout)}
          >
            <LogOut />
          </button>
        </header>
        <main key={project + path}>
          <div className="bar heading">
            <h1>{title}</h1>
            <div id="controls" />
            {action && (
              <button
                className="primary"
                onClick={() => set({ dialog: action })}
              >
                <Plus />
                {action}
              </button>
            )}
          </div>
          {title === "Overview" || title === "Analytics" ? (
            <Overview analytics={title === "Analytics"} />
          ) : job || title === "Dead Letter Queue" ? (
            <Jobs dead={!job} />
          ) : title === "Queues" ? (
            <Queues />
          ) : title === "Workers" ? (
            <Workers />
          ) : title === "Schedules" ? (
            <Schedules />
          ) : title === "Live Logs" ? (
            <Logs />
          ) : (
            <Tools title={title} project={p} user={user} />
          )}
        </main>
      </div>
      {dialog && (
        <Modal
          key={dialog}
          title={dialog.length === 36 ? "Job details" : dialog}
          close={() => set({ dialog: "" })}
        >
          {dialog === "Search" ? (
            <SearchMenu />
          ) : dialog === "Create project" ? (
            <ProjectForm />
          ) : dialog === "Create job" ? (
            <JobForm />
          ) : dialog === "Create queue" ? (
            <QueueForm />
          ) : dialog === "Create schedule" ? (
            <ScheduleForm />
          ) : dialog === "Notifications" ? (
            <div className="stack">
              <h3>
                <Radio /> Recent dead letters
              </h3>
              {dead?.items.length
                ? dead.items.map((j) => (
                    <button key={j.id} onClick={() => set({ dialog: j.id })}>
                      {j.name} · {j.error}
                    </button>
                  ))
                : "No failures"}
            </div>
          ) : (
            <JobDetail id={dialog} />
          )}
        </Modal>
      )}
    </div>
  );
}
function App() {
  const user = useQuery({
    queryKey: ["identity"],
    queryFn: () => request<User>("/auth/me"),
    refetchInterval: (q) => (q.state.data ? 600000 : false),
  });
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: () => request<Project[]>("/projects"),
    enabled: !!user.data,
  });
  const toast = ui((s) => s.toast);
  if (user.isPending) return <Loading />;
  if (!user.data) return <Auth />;
  if (!projects.data) return <Loading error={projects.error} />;
  return (
    <>
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
      <Shell projects={projects.data} user={user.data} />
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </QueryClientProvider>,
);
