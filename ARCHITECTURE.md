# QueueForge architecture

The dashboard and SDK talk to the versioned Express API. Nginx exposes the dashboard, API and Socket.IO gateway through a single origin. Each request uses a session or scoped API key. Membership checks bind reads and mutations to a project.

## Execution boundary

Producers commit a job, transition and outbox row in a PostgreSQL transaction. Schedulers project current state into Redis. Workers lock a queue, check capacity, pop a candidate atomically in Redis and conditionally claim it in PostgreSQL. Handlers start after commit. Only the current attempt with a live lease can persist a result. External effects require application-level idempotency.

Schedulers coordinate recurring work with row locks and unique occurrence records. Recovery rechecks expired leases under lock before failing or rescheduling attempts. Periodic sweeps reconstruct pending indexes from PostgreSQL. The gateway broadcasts project-scoped invalidations so clients can refresh their authorized snapshots.

## Implementation map

| Responsibility | Location |
| --- | --- |
| Submission, transitions, leases, schedules, recovery | [Queue engine](packages/queue-core), [Redis scripts](packages/redis) |
| Data model and migrations | [Database](packages/database) |
| Process entry points and dashboard | [Applications](apps) |
| Client and submission examples | [SDK](packages/sdk), [examples](examples) |
| Metrics, Nginx, monitoring and packaging | [Observability](packages/observability), [infrastructure](infrastructure) |
| Verification | [Automated tests](tests), [test report](TEST_REPORT.md) |

See [diagrams](docs/architecture.md), [locking](docs/distributed-locking.md), [failure handling](docs/fault-tolerance.md) and [design decisions](DECISIONS.md).
