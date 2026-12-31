# Verification report

The table covers full-stack verification on the development cloud machine. See the separate browser demo results below for GitHub Pages.

| Check | Result |
| --- | --- |
| pnpm db:migrate | Applied both migrations and verified repeat execution |
| pnpm db:seed | Created a demo owner, project, five queues and ten jobs |
| pnpm dev | Seven processes started. Vite proxied readiness and the browser flows |
| pnpm typecheck and pnpm lint | Passed |
| pnpm build | Passed for strict backend, SDK declarations and Vite assets. Bundle-size warning and Rollup annotation warnings |
| pnpm test | 6 passed |
| pnpm test:integration | 9 passed against real PostgreSQL and Redis |
| pnpm test:e2e | 3 original scenarios passed with Chromium on the development stack |
| Packaged browser checks | All 4 Playwright scenarios passed against the Docker stack through Nginx |
| Installed SDK | Built a tarball and installed it in an isolated project. A strict TypeScript client classified HTTP 401 correctly. The [package check](tests/smoke/packed-sdk.mjs) verified overlapping keyed submissions, actual results, two recurring completions, analytics and key revocation. |
| HTTP documentation | Matched all 67 live OpenAPI operations to the Postman collection by method and path |
| Restart and outage test | Recovered a paused accepted job after two schedulers restarted, Redis restarted, the queue index was removed and PostgreSQL was stopped and started |
| Docker Compose | Built with a trusted CA secret, migrated, started services and served requests with 2 then 5 workers and 2 schedulers |
| Observability | Prometheus reported API target up and a nonempty job gauge. Grafana health returned ok and provisioning completed. Optional online plugin and update calls were blocked |
| pnpm audit --prod | No known vulnerabilities reported after upgrades |
| k6 | 11,320 accepted and completed across six initial runs. Another 200 completed in two five-worker retry checks without a recorded deadlock. See docs/benchmarks.md for attempts and timings |

The unit, integration and browser suites contain **19 distinct tests**. Running the same browser scenario in multiple environments does not increase that count. Package checks, outage exercises and load runs are separate.

## Coverage

The unit suite checks deterministic ordering above JavaScript's safe integer limit, retry and jitter calculations, transition guards, submission validation, cron DST behavior and SDK retry safety.

Integration tests exercise login and refresh, key revocation and scopes, project isolation, concurrent idempotent submissions, reversed overlapping batches, outbox duplication, deferral of locked jobs, priority and FIFO, concurrency and rate limits, index reconstruction, manual changes to pending jobs, two scheduler ticks, process heartbeat, timeout, lease renewal, SIGKILL recovery, stale result rejection, replay, cancellation and simultaneous work by two independent processes.

Playwright checks registration and login, project creation, queue creation, retries and logs, dead letter replay, running cancellation, recurring jobs, mobile width, navigation, the SDK event stream, viewer restrictions, queue maintenance, the demo handlers, key creation and revocation, the API playground and worker inspection, per-project drain and resume, queue editing, priority and timing changes, export, bulk cancellation, membership removal and saved settings. It does not exercise every possible permission and dashboard control combination.

## Acceptance evidence

| Workflow | Where to verify it |
| --- | --- |
| Register, sign in, create a project and queue, inspect retries and cancel work | [Dashboard scenario](tests/e2e/dashboard.spec.ts) |
| Generate and revoke a key, submit a live request and inspect handler results | [Operations scenario](tests/e2e/operations.spec.ts) |
| Test SDK events, access restrictions and queue controls with separate users | [Access scenario](tests/e2e/access.spec.ts) |
| Change priority, reschedule, export, cancel a batch and drain a worker | [Maintenance scenario](tests/e2e/maintenance.spec.ts) |
| Check retry calculations, time zones, input validation and terminal states | [Unit tests](tests/unit/engine.test.ts) |
| Check immediate and delayed execution, order, claim limits, fencing, reconstruction and concurrency | [Real service tests](tests/integration/system.test.ts) |
| Interrupt storage and scheduling, then verify durable recovery | [Restart exercise](tests/chaos/restart.mjs) |
| Measure accepted work separately from final completions | [Workload generator](tests/performance/jobs.js) and [PostgreSQL queries](tests/performance/report.sql) |

## Regression checks

The first retry load probe exposed a dispatcher deadlock. A regression holds a job lock from another transaction, dispatches the available job and verifies that the deferred event survives until release. A second test concurrently submits eight keyed jobs in forward and reverse order, checks both responses and counts eight database rows.

Early integration runs on this shared machine timed out during process startup and container recreation. Another run expired short test leases under contention. The revised suite waits for recorded worker heartbeats, separates the crash fixture from healthy workers and checks lease extension and stale-result rejection directly. The nine integration tests then passed. The final run included six concurrent jobs on two workers and required exactly one attempt per job.

The final container rollout passed all four browser scenarios again. With five workers and two schedulers, the restart script removed the two Redis sorted sets for a paused queue, confirmed the API was unavailable during PostgreSQL downtime and resumed the queue after recovery. The accepted job completed on its first attempt and returned the expected mean of 10 for inputs 8 and 12. A final readiness call reported both data services online.

## Public demo

[The Pages workflow](https://github.com/ritesh-gitwork/QueueForge/actions/runs/52939587258) passed the demo build, all three browser tests and deployment. These additional tests cover worker execution, delayed and retried jobs, replay and cancellation, responsive layout and offline operation. The [public site](https://ritesh-gitwork.github.io/QueueForge/) runs entirely in a browser tab. The server stack and its Docker images are separate.

## Remaining verification

GitHub's full-stack verification job passed for 0c2dc8a. The separate container job failed at the Trivy step. The step's exit status alone does not establish the cause. The optional 100,000-job scenario, prolonged soak tests, full browser matrix and managed failover have not been run. The release review and operating constraints are in FINAL_AUDIT_REPORT.md and KNOWN_ISSUES.md.
