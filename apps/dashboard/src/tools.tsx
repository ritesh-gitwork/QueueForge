import { Textarea } from "./components/ui/textarea";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  act,
  client,
  Code,
  Loading,
  notify,
  request,
  stamp,
  Tabs,
  ui,
  useData,
  type User,
  type Project,
} from "./lib";
import { fields } from "./jobs";
function Keys() {
  const { data, error } =
    useData<{ name: string; scopes: string[]; id: string; expires: string }[]>(
      "/api-keys",
    );
  const [key, show] = useState("");
  async function generate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const { apiKey } = await request<{ apiKey: string }>(
        "/api-keys",
        "POST",
        {
          name: f.get("name"),
          scopes: f.getAll("scopes"),
          expires: new Date(
            Date.now() + Number(f.get("days")) * 86400000,
          ).toISOString(),
        },
      );
      show(apiKey);
      void client.invalidateQueries();
    } catch (e) {
      notify(String(e));
    }
  }
  if (!data) return <Loading error={error} />;
  return (
    <div className="stack">
      <form className="panel" onSubmit={generate}>
        <h2>Generate API key</h2>
        <div className="grid2">
          <label>
            Key name
            <input name="name" required />
          </label>
          <label>
            Expires in days
            <input
              type="number"
              name="days"
              min={1}
              max={365}
              defaultValue={30}
            />
          </label>
        </div>
        <div className="row wrap">
          {["read", "jobs", "queues", "schedules"].map((s) => (
            <label key={s} className="row">
              <input
                name="scopes"
                value={s}
                type="checkbox"
                defaultChecked={["read", "jobs"].includes(s)}
              />
              {s}
            </label>
          ))}
        </div>
        <button className="primary">Generate key</button>
        {key && (
          <>
            <p>Copy this key now. It will only be shown once.</p>
            <Code value={key} />
            <button type="button" onClick={() => show("")}>
              Dismiss
            </button>
          </>
        )}
      </form>
      {data.map((k) => (
        <div key={k.id} className="panel bar wrap">
          {k.name}
          <code>{k.scopes.join(" · ")}</code>
          <small>Expires {stamp(k.expires)}</small>
          <button
            onClick={() =>
              confirm("Revoke this key?") &&
              act("/api-keys/" + k.id, {}, "DELETE").then(() => show(""))
            }
          >
            Revoke
          </button>
        </div>
      ))}
    </div>
  );
}
const example = {
  queue: "default",
  name: "process-data",
  payload: { values: [1, 2, 3] },
};
const endpoints = {
  "POST /jobs": ["jobs.add", example],
  "GET /queues": ["queues.list", null],
  "POST /queues": ["queues.create", { name: "default" }],
  "GET /schedules": ["schedules.list", null],
  "POST /schedules": ["schedules.create", { ...example, intervalMs: 60000 }],
} as const;
const sdk = (method: string, body: string) =>
  "import { QueueForge } from '@queueforge/sdk'\n\nconst client = new QueueForge({\n  baseUrl: '" +
  location.origin +
  "/api/v1',\n  apiKey: process.env.QUEUEFORGE_API_KEY!\n})\nconst result = await client." +
  method +
  "(" +
  body +
  ")";
function Playground() {
  const [endpoint, change] = useState<keyof typeof endpoints>("POST /jobs"),
    [text, edit] = useState(JSON.stringify(example, null, 2)),
    [response, show] = useState<unknown>(),
    [info, status] = useState("");
  const [method, path] = endpoint.split(" ");
  const url = location.origin + "/api/v1" + path;
  async function send() {
    try {
      const start = performance.now();
      const r = await fetch("/api/v1" + path, {
        method,
        body: text ? JSON.stringify(JSON.parse(text)) : undefined,
        headers: {
          "Content-Type": "application/json",
          "X-Project-Id": ui.getState().project,
        },
      });
      show(await r.json());
      status(r.status + " · " + Math.round(performance.now() - start) + " ms");
    } catch (e) {
      notify(String(e));
    }
  }
  const curl =
    "curl -X " +
    method +
    " " +
    url +
    ' -H "Authorization: Bearer $QUEUEFORGE_API_KEY"' +
    (text
      ? ' -H "Content-Type: application/json" -d ' +
        "'" +
        text.replaceAll("'", "'\\''") +
        "'"
      : "");
  const js =
    "await fetch('" +
    url +
    "', {\n  method: '" +
    method +
    "',\n  headers: {Authorization:'Bearer '+process.env.QUEUEFORGE_API_KEY,'Content-Type':'application/json'},\n  body: " +
    (text ? "JSON.stringify(" + text + ")" : "undefined") +
    "\n})";
  return (
    <div className="split equal">
      <div className="panel stack">
        <select
          aria-label="Endpoint"
          value={endpoint}
          onChange={(e) => {
            const k = e.target.value as keyof typeof endpoints;
            change(k);
            edit(
              endpoints[k][1] ? JSON.stringify(endpoints[k][1], null, 2) : "",
            );
          }}
        >
          {Object.keys(endpoints).map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        {method === "POST" && (
          <Textarea
            aria-label="Request body"
            rows={12}
            value={text}
            onChange={(e) => edit(e.target.value)}
          />
        )}
        <button className="primary" onClick={send}>
          Send request
        </button>
        <h3>Response {info}</h3>
        <Code value={response} />
      </div>
      <div className="panel stack">
        <h2>Use in your app</h2>
        <Tabs items={["cURL", "JavaScript", "SDK"]}>
          {(n) => (
            <Code value={[curl, js, sdk(endpoints[endpoint][0], text)][n]} />
          )}
        </Tabs>
      </div>
    </div>
  );
}
function Team({ project }: { project: Project }) {
  const { data, error } =
    useData<{ userId: string; user: { email: string }; role: string }[]>(
      "/team",
    );
  return (
    <section className="panel stack">
      {project.members[0].role === "OWNER" && (
        <form onSubmit={(e) => act("/team", fields(e))}>
          <h2>Add or update a member</h2>
          <label>
            Registered email
            <input required name="email" type="email" />
          </label>
          <select aria-label="Role" name="role">
            {["VIEWER", "DEVELOPER", "ADMIN"].map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
          <button>Save member</button>
        </form>
      )}
      {!data ? (
        <Loading error={error} />
      ) : (
        data.map((m) => (
          <div key={m.userId} className="line wrap">
            {m.user.email}
            <small>{m.role}</small>
            {m.role !== "OWNER" && project.members[0].role === "OWNER" && (
              <button
                onClick={() =>
                  confirm("Remove member?") &&
                  act("/team/" + m.userId, {}, "DELETE")
                }
              >
                Remove
              </button>
            )}
          </div>
        ))
      )}
    </section>
  );
}
function Settings({ project, user }: { project: Project; user: User }) {
  const sessions =
    useData<{ id: string; createdAt: string }[]>("/auth/sessions");
  return (
    <div className="stack">
      <form
        className="panel"
        onSubmit={(e) => act("/projects/" + project.id, fields(e), "PATCH")}
      >
        <h2>Project settings</h2>
        <Code value={project.id} />
        <label>
          Name
          <input name="name" defaultValue={project.name} required />
        </label>
        <label>
          Environment
          <select name="environment" defaultValue={project.environment}>
            {["Development", "Staging", "Production"].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <button>Save settings</button>
      </form>
      <section className="panel stack">
        <h2>Sessions</h2>
        <p>{user.email}</p>
        {sessions.data?.map((s) => (
          <div className="bar" key={s.id}>
            {stamp(s.createdAt)}
            {s.id === user.sessionId ? (
              "Current session"
            ) : (
              <button
                onClick={() => act("/auth/sessions/" + s.id, {}, "DELETE")}
              >
                End session
              </button>
            )}
          </div>
        ))}
      </section>
    </div>
  );
}
export function Tools({
  title,
  project,
  user,
}: {
  title: string;
  project: Project;
  user: User;
}) {
  const [cursor, page] = useState("");
  const logs = useData<
    { id: number; actor: string; createdAt: string; action: string }[]
  >(
    "/audit?" + (cursor ? "cursor=" + cursor : ""),
    10000,
    title === "Audit Logs",
  );
  const health = useData<Record<string, string>>(
    "/ready",
    5000,
    title === "System Health",
  );
  const connected = ui((s) => s.connected);
  if (title === "API Playground") return <Playground />;
  if (title === "API Keys") return <Keys />;
  if (title === "Team") return <Team project={project} />;
  if (title === "Settings") return <Settings project={project} user={user} />;
  if (title === "Audit Logs")
    return (
      <section className="panel stack">
        {!logs.data ? (
          <Loading error={logs.error} />
        ) : (
          logs.data.map((l) => (
            <div key={l.id} className="line wrap">
              <small>{stamp(l.createdAt)}</small>
              <code>{l.action}</code>
              <small>{l.actor}</small>
            </div>
          ))
        )}
        <div className="bar">
          <button onClick={() => page("")}>Latest</button>
          <button
            disabled={logs.data?.length !== 100}
            onClick={() => page(String(logs.data!.at(-1)!.id))}
          >
            Older
          </button>
        </div>
      </section>
    );
  if (title === "System Health")
    return (
      <section className="panel stack">
        <h2>Service checks</h2>
        {health.data ? (
          <>
            {Object.entries({
              ...health.data,
              api: "online",
              realtime: connected ? "online" : "offline",
            }).map(([k, v]) => (
              <div className="line" key={k}>
                {k}
                <strong>{v}</strong>
              </div>
            ))}
          </>
        ) : (
          <Loading error={health.error} />
        )}
        <Link to="/workers">View worker health →</Link>
      </section>
    );
  if (title === "Documentation")
    return (
      <section className="panel stack">
        <h2>Start processing jobs</h2>
        <p>
          Create a queue, then submit a JSON payload to a registered handler.
          Each worker leases one attempt at a time per available slot. Repeated
          delivery is possible. Use job IDs to deduplicate external effects.
        </p>
        <Link to="/queues">Manage queues →</Link>
        <Link to="/api-playground">Try the API →</Link>
        <a href="/docs/" target="_blank" rel="noreferrer">
          Open Swagger UI ↗
        </a>
        <a href="/api/v1/openapi.json">OpenAPI specification ↗</a>
      </section>
    );
  return (
    <section className="panel stack">
      <h2>Install from the workspace</h2>
      <Code value="pnpm --filter @queueforge/sdk build\npnpm add ./packages/sdk" />
      <p>
        Create a default queue and a key with read and jobs scopes. Set
        QUEUEFORGE_API_KEY on your server.
      </p>
      <Code value={sdk("jobs.add", JSON.stringify(example, null, 2))} />
      <Link to="/api-keys">Generate API key →</Link>
    </section>
  );
}
