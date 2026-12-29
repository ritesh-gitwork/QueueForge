# QueueForge implementation audit

## Resolved findings

| Severity | Finding and root cause | Resolution and evidence |
| --- | --- | --- |
| High | During a retry storm, the dispatcher held a job lock while waiting on another job in a queue and worker lock cycle | Skip locked jobs, retain pending events and allow foreign key references during claims. The regression checks pending and delivered events independently. All 200 jobs in two repeat workloads finished on their second attempt with zero recorded deadlocks. |
| Medium | Concurrent overlapping bulk requests could acquire advisory locks in opposite orders | Acquire distinct lock IDs in numeric order, then insert in client order. Two reversed batches produced eight unique rows for eight keys. |
| Medium | Integration fixtures timed process startup as job execution and used crash-length leases for healthy workers | Await stored heartbeats, separate worker fixtures and explicitly assert lease extension beyond five seconds. All nine integration cases passed. |
| High | Native Prisma engine download could not retrieve a verified artifact | Chose the JavaScript generator and driver adapter. Applied reviewed SQL with a digest-checked transaction runner. Repeat migration succeeded. |
| High | Initial dependency audit reported eight high and twelve moderate advisories | Updated Sharp, Nodemailer and transitive dependency constraints. Production dependency audit subsequently reported zero known vulnerabilities. |
| High | Restrictive checkout file modes made non-root images unreadable | Explicit runtime ownership and configuration permissions. API and dashboard start as non-root users. |
| High | Recreating a backend left Nginx targeting an old container IP | Use Docker DNS resolution with a bounded cache and retest through the gateway. |
| Medium | An inherited HTTP proxy intercepted a container loopback health check | The dashboard probe uses a direct loopback request. The storage check also returns 503 on failure. |
| Medium | Project creation could race the project listing and delay Socket.IO authorization | Bind the connection effect to the selected membership as well as the ID. Update the local list before switching projects. Browser test observed a live connection. |
| Medium | Global JSON filtering could strip legitimate handler payload fields | Limit lease-token omission to job-shaped responses. Preserve token-named user fields in integration coverage. |
| Medium | Incorrect CPU microsecond conversion in the first benchmark | Corrected the worker calculation and excluded the invalid CPU samples from the first report. |
| Medium | Session metrics could expose totals from other tenants | Restrict public route to project admins and compute scoped values. Aggregate metrics are bound to a separate internal Compose listener. |

## Verification scope

Local checks passed for lint, strict TypeScript, the production build, six unit tests, nine integration tests, four browser scenarios, an installed SDK consumer and the production dependency audit. Compared all 67 reported API operations with the Postman collection. Read the queue state and locking paths, API scope checks, schedule tick, CPU and cancellation handlers, dashboard routes, container setup and CI. Exercised concurrent claims, key revocation, role restrictions, outbox redelivery, crash fencing, cooperative cancellation and real service outages. See [test results](TEST_REPORT.md) and [benchmark procedure](docs/benchmarks.md). Browser coverage targets representative paths and does not prove every control, error state or accessibility interaction.

## Assessment

Suitable for a local portfolio demonstration and engineering evaluation. Require a security and capacity review before internet exposure. Priorities include hardening tenant and ingress policy, backing up PostgreSQL and testing restore, defining operational thresholds, improving queue discovery at scale, and collecting long-duration mixed-workload evidence. See [remaining issues](KNOWN_ISSUES.md).
