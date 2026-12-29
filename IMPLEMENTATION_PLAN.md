# QueueForge delivery plan

1. Bootstrap pnpm, strict TypeScript, PostgreSQL and Redis.
2. Model project access, queues, job history and outbox.
3. Implement enqueue, dispatch and claim through a working worker.
4. Fence results, retries, dead letters and cancellation.
5. Renew leases, report worker health and recover stalls.
6. Coordinate schedules and stream project events.
7. Integrate HTTP, SDK and trusted examples.
8. Build the operator dashboard.
9. Instrument and aggregate real runs.
10. Exercise concurrency, recovery, HTTP and browser flows.
11. Package, document, audit and verify.

## Implementation and evidence

| Phase | Main files and directories | Verification |
| --- | --- | --- |
| 1 | package.json, pnpm-lock.yaml, tsconfig.json, docker-compose.dev.yml | Frozen installation and strict checks |
| 2 | packages/database, packages/config, packages/shared | Migration replay, seed and PostgreSQL persistence |
| 3 | packages/queue-core, packages/redis | Concurrent submissions, claim order, contention and reconstruction |
| 4 | packages/queue-core/index.ts, apps/worker | Timeout, retries, replay, cooperative cancellation and stale completion |
| 5 | apps/recovery, apps/worker/index.ts | Recorded heartbeats, SIGKILL, replacement lease extension and fencing |
| 6 | apps/scheduler, apps/realtime, packages/queue-core/schedules.ts | Concurrent schedule ticks, DST and Socket.IO subscription |
| 7 | apps/api, apps/demo-webhook, packages/sdk, examples | Authentication, API key scope, role enforcement and real handlers |
| 8 | apps/dashboard, docs/screenshots | Chromium workflows in tests/e2e |
| 9 | packages/observability, infrastructure/prometheus, infrastructure/grafana | Health, metrics and provisioning checks |
| 10 | tests/unit, tests/integration, tests/chaos, tests/performance | [Test evidence](TEST_REPORT.md) and [measured workloads](docs/benchmarks.md) |
| 11 | Dockerfile, docker-compose.yml, infrastructure/nginx, .github/workflows, docs | Local container rollout, production dependency audit and [readiness review](FINAL_AUDIT_REPORT.md) |

See [the status ledger](PROJECT_STATUS.md) for milestones, [design decisions](DECISIONS.md) for the rationale and [known issues](KNOWN_ISSUES.md) for remaining deployment work.
