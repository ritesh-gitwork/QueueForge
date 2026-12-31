# QueueForge

**Ship background jobs with confidence.**

QueueForge is a TypeScript background job platform with an original queue engine. Submit a job through the dashboard, SDK or HTTP API. Inspect every attempt, cancel work, schedule recurring tasks and recover expired leases. PostgreSQL is the durable authority. Redis indexes pending jobs and distributes live notifications.

**[Try QueueForge in your browser](https://ritesh-gitwork.github.io/QueueForge/)** · [Source for the demo](apps/dashboard/demo)

The free interactive demo runs six sample jobs in two browser worker slots. Open **simulate-failure** to inspect its retry, or pause the queue and submit jobs at different priorities. Your work stays in the tab and resets on reload. The demo shares QueueForge’s transition rules and backoff calculations. Use the Docker stack below for the distributed engine, durable storage, accounts and API.

![QueueForge dashboard, showing a real seeded project](docs/screenshots/dashboard.png)

[Sign-in screen](docs/screenshots/login.png) · [Mobile overview](docs/screenshots/mobile.png) · [HTTP reference](docs/api-reference.md) · [SDK guide](docs/sdk-guide.md) · [Test evidence](TEST_REPORT.md)

## Run the stack

Install Docker with Compose v2 and BuildKit. Run from the repository root.

```sh
docker compose up --build
```

Open **http://localhost:8090**. Use **Explore live demo** to create a fresh sandbox account and submit ten real jobs. Its credentials are generated in the browser and discarded, so use **Create account** for a returning workspace. The demo stores data in the local database. One handler deliberately ends in DEAD. One fails once before completing. Mailpit receives email at http://localhost:8026. Swagger UI is at http://localhost:8090/docs/.

For a manual walkthrough, create a project and a queue named default. Choose Create job, select long-running and open its row. Watch progress and cancel before completion. Try permanent-failure to inspect a dead letter, then simulate-failure to examine a successful retry. Replays preserve the original and can repeat external effects.

```sh
docker compose up -d --scale worker=5 --scale scheduler=2
docker compose --profile monitoring up -d grafana prometheus
docker compose logs -f worker
docker compose down
```

Use separate Compose project names for isolated deployments. The bundled local credentials, open registration and examples are intended for development. See [deployment](docs/deployment.md) for TLS, trusted build CAs, configuration, backups and security.

## Develop on the host

Use Node 24, pnpm 10.32.1, Docker and a POSIX shell. Use a separate development stack when running integration tests. Never point tests at live customer data.

```sh
cp .env.example .env
pnpm install --frozen-lockfile
docker compose -p queueforge-dev -f docker-compose.dev.yml up -d --wait
pnpm db:migrate
pnpm db:seed
pnpm dev
```

Skip the copy when .env already exists. Seeding creates an optional demo account, prints a random password once and submits jobs with stable keys. Open http://localhost:5173. Vite proxies API port 4000 and Socket.IO port 4001. The webhook receiver uses 4002. Local PostgreSQL, Redis, SMTP and Mailpit UI use ports 5432, 6379, 1025 and 8025. The development command starts seven processes. For a single service run `pnpm exec tsx apps/worker/index.ts`, substituting api, scheduler, realtime, recovery or demo-webhook as needed.

Configure DATABASE_URL, REDIS_URL, ORIGIN, SECURE_COOKIES, WORKER_QUEUES, WORKER_CONCURRENCY, JOB_LEASE_DURATION and heartbeat settings in [.env.example](.env.example). The full Compose file uses internal service names, COMPOSE_ORIGIN and POSTGRES_PASSWORD. Keep local secrets out of Git.

## Submit with TypeScript

Build the SDK with `pnpm --filter @queueforge/sdk build`, [install it locally](docs/sdk-guide.md) and generate a project key with read and jobs scopes. The example assumes the default queue exists.

```ts
import { QueueForge } from '@queueforge/sdk'

const client = new QueueForge({
  apiKey: process.env.QUEUEFORGE_API_KEY!,
  baseUrl: 'http://localhost:8090/api/v1'
})

const job = await client.jobs.add({
  name: 'process-data',
  queue: 'default',
  payload: { values: [2, 4, 6] },
  idempotencyKey: 'report:batch-17',
  priority: 2,
  maxAttempts: 3,
  backoff: { type: 'jitter', delay: 1000 }
})
console.log(await client.jobs.wait(job.id))
```

Use [the Postman collection](docs/QueueForge.postman_collection.json) or the dashboard playground to try HTTP requests. Handler examples live in [examples](examples). Review and register new trusted handlers in [the worker registry](apps/worker/handlers.ts).

## Architecture

```mermaid
flowchart LR
  Dashboard --> Nginx
  SDK --> Nginx
  Nginx --> API
  Nginx --> Gateway
  API --> PG[(PostgreSQL)]
  Scheduler <--> PG
  Scheduler --> Redis[(Redis)]
  Redis --> Gateway
  Workers <--> Redis
  Workers <--> PG
  Recovery <--> PG
  Workers --> Mailpit
  Workers --> Webhook
  Prometheus --> API
  Grafana --> Prometheus
```

- **Application** uses Node, Express, strict TypeScript, Prisma with the pg adapter, Zod, Socket.IO, Pino, OpenAPI, Nodemailer and Sharp. All scheduling, retries, claiming and recovery run in repository code.
- **Dashboard** uses React, Vite, Tailwind, shadcn/ui, Radix Dialog, Lucide, React Router, TanStack Query, Zustand, React Hook Form, Zod and Recharts. Press Ctrl+K or Cmd+K to search pages and jobs.
- **Operations** include worker registration, per-project drain, queue pause and rate limits, UTC delays, timezone-aware cron, retention, scoped API keys, session rotation and audit records.

### Job lifecycle

```mermaid
flowchart LR
  DELAYED --> WAITING --> ACTIVE --> COMPLETED
  ACTIVE --> FAILED
  FAILED --> RETRYING --> WAITING
  FAILED --> DEAD
  ACTIVE --> CANCEL_REQUESTED --> CANCELLED
  WAITING --> CANCELLED
  DELAYED --> CANCELLED
  RETRYING --> CANCELLED
```

1. The API commits a job, transition and outbox event. A scheduler projects the latest state into Redis. Priorities range from 1 critical to 5 background. Padded sequences break ties. Configurable aging protects older jobs.
2. A worker locks the queue, checks capacity, pops a candidate atomically and verifies the database state. Each committed claim has its own attempt token. The worker renews that lease while the handler runs.
3. The handler can log progress, honor an abort signal and return structured output. The worker locks the job and validates its lease before committing the result. Retryable failures use fixed, linear, exponential or jittered delays. maxAttempts includes the initial claim.
4. Recovery fails expired attempts and requeues them within budget. Stale workers cannot commit. A sweep rebuilds Redis from pending rows. Delivery is **at least once**. Use stable business identifiers for external effects.

### Core relationships

```mermaid
erDiagram
  User ||--o{ ProjectMember : joins
  Project ||--o{ ProjectMember : grants
  Project ||--o{ Queue : contains
  Queue ||--o{ Job : owns
  Queue ||--o{ Schedule : configures
  Schedule ||--o{ ScheduleOccurrence : emits
  Job ||--o{ JobAttempt : runs
  Job ||--o{ JobStateTransition : records
  Job ||--o{ JobLog : writes
  Job ||--o| DeadLetter : exhausts
  Project ||--o{ Worker : registers
```

[Full schema and indexes](docs/database-design.md) · [Worker sequence](docs/architecture.md) · [Lifecycle](docs/job-lifecycle.md) · [Retry policy](docs/retry-mechanism.md) · [Failure playbook](docs/fault-tolerance.md) · [Redis layout](docs/redis-data-structures.md) · [Locking](docs/distributed-locking.md) · [System design](docs/system-design.md) · [Scaling](docs/scaling.md)

## Verification

Run the database migrations first. Use disposable PostgreSQL and Redis services with application processes stopped for integration tests. The suite starts and kills its own workers. Browser tests need the complete development app and Mailpit.

```sh
pnpm lint
pnpm typecheck
pnpm build
pnpm test
pnpm test:integration
pnpm exec playwright install chromium
# In another terminal, start pnpm dev
pnpm test:e2e
# With the full Compose stack running and k6 installed
pnpm test:load
```

For packaged browser tests set BASE_URL=http://localhost:8090. To use an existing browser binary set CHROME_BIN. Run `QUEUEFORGE_CHAOS_PROJECT=disposable pnpm test:chaos` only in an isolated Compose project with the images built and the gateway port available. The command deliberately stops storage services.

A two-worker local k6 run accepted **1,000 submissions** and recorded **1,000 completed jobs** in **34.048 seconds** from first creation to final completion. A separate paced run on five workers finished **10,000 distinct jobs** in **479.732 seconds** with zero extra attempts. See [benchmarks](docs/benchmarks.md) for measurement methodology, workloads and limitations.

## Readiness

This is a single-host development and evaluation stack. The primary database, Redis topology, polling overhead, local example services, tenant quotas and disaster-recovery procedures require review before production deployment. Next engineering steps include sharding hot queues, reducing heartbeat and polling traffic, continuous restore tests and adding distributed ingress limits. See [known issues](KNOWN_ISSUES.md), [decisions](DECISIONS.md), [implementation ledger](PROJECT_STATUS.md), [review](FINAL_AUDIT_REPORT.md) [50 interview questions](docs/interview-preparation.md) and [three resume bullets](docs/resume.md).
