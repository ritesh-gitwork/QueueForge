# Fifty QueueForge engineering questions

## Authority and failure

### 1. Why build a queue engine here?

The learning goal is to implement the protocols that libraries normally encapsulate. In packages/queue-core you can trace a submission through dispatch, candidate selection, lease assignment, retry and acknowledgement. A team choosing a production service should compare the maintenance cost with a managed queue.

### 2. Why combine Redis and PostgreSQL?

PostgreSQL can atomically store a job, transition and outbox row. Redis can cheaply answer which queue has candidates and return ordered members. Splitting these concerns adds repair work. The database remains decisive if a projection is stale.

### 3. How does atomic claiming work?

claimJob locks the queue, checks the worker and available capacity and calls one Lua pop. It locks and revalidates the candidate before creating an attempt. Only a committed ACTIVE attempt can enter the registry. A popped entry alone gives no authority.

### 4. What if two workers select the same job?

The queue lock serializes checks. Lua removes the ready and age memberships together. Even if a repair recreates the candidate during a race, a later database check requires WAITING, the correct queue and a due timestamp. The second worker cannot claim an active job.

### 5. How are stale acknowledgements rejected?

Each attempt has a new UUID. finish locks the job and checks both token equality and time against PostgreSQL. An old result cannot pass after expiration even if recovery has yet to assign a replacement. Recovery itself uses the expired deadline predicate.

### 6. What happens when Redis crashes?

Writes that commit to PostgreSQL remain accepted. Dispatch will fail or time out and leave events for another attempt. The scheduler sweeps pending rows and recreates the ready, age and due indexes. Live updates can be lost, so clients query the durable state again.

### 7. What happens when PostgreSQL crashes?

The readiness endpoint fails and workers cannot commit starts or results. A renewal error aborts the handler where supported. Recovery examines leases after database service returns. This assumes committed storage survives. A lost volume requires backup restoration.

### 8. How is a crashed worker's job recovered?

The attempt remains ACTIVE until its lease expires. Recovery locks it and records a failed attempt and a stall. It schedules a retry if both budgets allow. Another worker can claim the promoted job. The integration suite kills a child process and verifies the attempt number increases.

### 9. How is exponential backoff calculated?

Attempt one uses the base interval. Each later failure doubles it until the configured cap. The jitter strategy draws from the upper half of that capped value. Saving the computed timestamp means a scheduler restart does not draw again.

### 10. How are duplicate external effects avoided?

The demo receiver stores a primary-keyed receipt under the job ID. The first insertion is the effect and repeated inserts do nothing. A real payment gateway needs a stable payment operation identifier, particularly when a replay gets a new job UUID.

### 11. How are priorities represented?

Redis scores encode only the five priority levels. Smaller scores win. Equal-score members start with a padded enqueue sequence. A separate age set can grant a long-waiting job precedence. The queue configuration provides the default priority and aging interval.

### 12. How would you plan for one million jobs a day?

Start with 11.6 submissions per second on average. Measure peak and retry amplification, payload size and handler duration. Use those to size concurrency and storage. A synthetic short-job average does not establish a sustained daily capacity for real I/O.

### 13. How do schedule replicas coordinate?

Each tick selects a due schedule using a PostgreSQL row lock with SKIP LOCKED. The job, occurrence and updated cursor share one transaction. A primary key on schedule and due instant makes duplicates invalid even if another code path attempts insertion.

### 14. What exactly is FIFO here?

A PostgreSQL sequence gives an unambiguous order across submissions. Padded Redis members preserve it lexicographically beyond JavaScript's safe integer range. Ordering is among visible, eligible peers. Commit timing, projection delay, aging, concurrent execution and retries can change actual completion order.

### 15. How does a network partition affect a handler?

If the worker cannot renew, it signals cancellation locally and stops trusting the attempt. The database decides when a retry can start. External systems can still observe the disconnected worker's earlier request. Side effects need their own duplicate policy.

### 16. Why is exactly-once execution difficult?

An external service can succeed immediately before a worker loses connectivity. No database transaction here can atomically include a remote SMTP exchange. Retrying preserves liveness but can resend a message. The explicit contract is at-least-once with fenced durable results.

### 17. Where is rate limiting enforced?

The queue row stores token balance and last refill. Under lock, elapsed database time creates tokens at the configured starts per second, capped at one second of capacity. A candidate must consume one. This coordinates all workers and survives Redis loss.

### 18. How are retry storms mitigated?

The default jitter spreads retry timestamps. Caps bound both delay and number of starts. A queue concurrency limit bounds outstanding leases and the rate bucket bounds new starts. Explicit fixed delays can still synchronize, so use them deliberately.

### 19. What are the primary bottlenecks?

A hot queue serializes start transactions. Each transition, attempt, heartbeat and log creates database traffic. Large aggregates can compete with writes. Profile queue lock waits, query durations and outbox age before deciding that more workers will help.

### 20. How would multi-region operation change the design?

Keep one writable authority per queue and route commands to its home region. Define failover fencing and data loss objectives before promoting a replica. Active-active scheduling needs coordinated ownership. A duplicated Redis projection cannot resolve conflicting commits.

## Scheduling and worker details

### 21. Why a transactional outbox?

A PostgreSQL insert and a Redis write can fail independently. Persisting the job and its dispatch intent together removes the gap where a committed job has no publication record. The extra writes buy a recoverable handoff and make retries explicit.

### 22. What if messages arrive out of order?

Dispatchers reload job state under lock instead of applying event deltas. Replaying an old waiting event after completion removes memberships. Socket events may still describe historical transitions. The UI invalidates queries and retrieves current state.

### 23. What if a worker dies between pop and commit?

PostgreSQL rolls the transaction back. The pending row remains, but the Redis candidate is gone. A rotating repair sweep re-adds the member even if its original outbox row was already consumed. Repair period and backlog determine the extra delay.

### 24. How is early execution prevented?

The scheduler compares the sorted-set score with a PostgreSQL timestamp. It locks the row and checks the durable scheduledAt again. The final claim also checks the database clock. A stale due entry after rescheduling cannot authorize an early start.

### 25. How is starvation addressed?

The oldest eligible age-set member wins when its scheduled timestamp crosses the configured threshold. Otherwise priority and sequence decide. Aging trades strict priority for eventual progress. A large overdue backlog can delay newly arriving critical work.

### 26. What is the difference between pause and drain?

Pause blocks claims at the queue lock. Existing active work continues. Drain cancels pending jobs in batches while paused, recording a reason and actor. Producers can keep submitting, so stop producers if a stable empty queue is required.

### 27. Why renew leases independently from worker heartbeats?

A healthy process can have a stalled job, and a missing heartbeat can be a transient reporting failure. Per-attempt renewal proves authority for one execution. Worker presence is advisory operational data. Recovery depends on the lease deadline.

### 28. How do worker shutdowns behave?

SIGTERM stops new polling, marks the process draining and waits for current tasks. A claim already in flight can still finish. Compose eventually terminates a process exceeding its grace period. Such attempts use the normal lease recovery path.

### 29. Why can an execution timeout be soft?

AbortSignal requires cooperation. Timers and fetch observe abort, and the CPU demo terminates its worker thread. Some native operations and SMTP calls continue until their own return or timeout. Completion checks the signal before reporting success.

### 30. What is special about running cancellation?

The request locks the job and records CANCEL_REQUESTED. The worker observes that state at renewal and aborts. Its next completion path records cancellation. If completion committed first, an invalid transition is rejected. This prevents rewriting a completed job.

### 31. How are permanent errors classified?

Unknown handlers, schema failures and PermanentError bypass the normal retry budget. Transient exceptions go through the selected backoff. Classify provider errors explicitly in production, since a malformed recipient and a provider outage require different remediation.

### 32. How does a replay preserve evidence?

The replay path reads a DEAD record, copies handler and policy settings and creates a new job with replayOf. Original attempts remain intact. A caller can supply a replacement payload and a fresh submission key. Cleanup can eventually remove the original.

### 33. Why bound catch-up after scheduler downtime?

Unbounded replay can swamp downstream systems and block the schedule row for too long. Catch-up processes the oldest missed instants up to its limit, then advances beyond the present. Once collapses the gap into one submission. Skip ignores overdue events beyond its grace interval.

### 34. What are the implications of daylight saving?

A calendar rule uses cron-parser in its IANA timezone. An interval advances by elapsed milliseconds. A wall-clock day can be 23 or 25 hours. The test checks a local morning schedule across the New York spring transition.

### 35. Why use worker threads for CPU jobs?

The main event loop has to renew leases, signal aborts and send heartbeats. Running a large synchronous loop there could trigger recovery during valid work. The demo thread receives a bounded iteration count and executes fixed trusted code.

## API, security and observability

### 36. How does tenant isolation work?

Session routes resolve a ProjectMember before processing the request. API keys are tied to a project and cannot select another via a header. Record queries constrain projectId or traverse a project-owned relation. The integration suite reads a foreign job and its logs.

### 37. How are API keys stored?

A key contains a cryptographically random value shown once. The server stores its digest, scopes and expiry. Deleting the record revokes future authentication. Existing Socket.IO connections are rechecked periodically, leaving a short revocation window.

### 38. Why use rotating opaque session cookies?

Opaque tokens allow session revocation through PostgreSQL. Rotation atomically replaces the digest pair, so a prior refresh token cannot rotate twice. The browser shares a pending refresh promise within a page. Simultaneous separate tabs can still race.

### 39. How does CSRF protection work?

HTTP-only SameSite cookies limit cross-site use. The middleware rejects unsafe requests with an unexpected Origin and requires JSON for cookie-authenticated writes. Production must set a precise allowed origin, HTTPS and secure cookies. CORS alone would be insufficient.

### 40. How are dangerous webhook targets avoided?

The trusted operator supplies WEBHOOK_URL. A job supplies only JSON, and redirect handling is disabled. The playground exposes a fixed endpoint map. Add egress controls to constrain custom handlers and protect internal services in production.

### 41. How are log secrets protected?

The worker strips common bearer, credential and sensitive metadata patterns. Pino redacts configured structured fields. Stack information is restricted by role. Pattern redaction is incomplete by nature. Never put secrets in arbitrary payloads, log messages or job results.

### 42. Why combine Socket.IO and polling?

A socket shortens feedback time. A lost transient event should have no effect on execution correctness. Clients invalidate cached reads on a change or reconnect, and periodic queries cover silent losses. Persisted logs are paged independently.

### 43. How are dashboard subscriptions authorized?

The gateway validates the session or API key, resolves the allowed project and joins the corresponding room. Clients cannot supply another room after connecting. Each gateway subscribes to the shared Redis channel and sends minimal event identifiers.

### 44. What does a success rate mean?

The summary counts unique completed jobs divided by completed plus dead jobs from a creation cohort. Pending and cancelled jobs do not enter this denominator. A job that fails once and then completes contributes one success and one failed attempt to different views.

### 45. How are latency percentiles computed?

PostgreSQL percentile_cont interpolates the distribution of retained last attempt durations for the selected cohort. That is distinct from creation-to-first-claim wait and end-to-end time. The performance SQL allows the same calculation for a specific load-test project.

### 46. How is metric cardinality controlled?

The internal Prometheus exporter produces service-wide gauges without job, payload or worker labels. Detailed investigation uses database queries with IDs. Counts of retained records can fall after deletion, so these metrics must be treated as gauges even when their names end in total.

### 47. What is the purpose of cursor pagination?

A sequence or unique row cursor lets the server continue after the last displayed job. New arrivals do not require an ever-growing offset. Sorting on mutable duration or priority can shift rows between requests. Stable sequence ordering is preferable for consistent exports.

### 48. How would you diagnose a stuck queue?

Check pause, archive and subscription settings. Inspect online registrations, active leases, queue rate settings, scheduler lag and outbox backlog. Compare pending database rows to projected Redis membership. If leases expire repeatedly, inspect event-loop blocking and storage errors.

### 49. What does the load test actually prove?

The k6 acceptance counter checks individual 201 responses and job IDs. A separate PostgreSQL query checks unique keys, completion, extra attempts and execution span. Neither test proves the absence of duplicated remote effects. The workload and available CPU materially affect the results.

### 50. Which evidence would you require before production?

I would repeat the fault tests against the intended topology, exercise backup restore and failover, review tenant boundaries and rate limits, and run prolonged workloads with representative handlers. The current tests validate specific behaviors on one host. They do not establish multi-region durability or a service-level objective.
