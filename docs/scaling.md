# Capacity and backpressure

One million jobs per day averages about 11.6 submissions per second. This is arithmetic, not a capacity claim. Size for peak processing and handler time. As a starting estimate, slots ≈ peak jobs/second × mean execution seconds divided by target utilization. Include retries in demand. Measure database commit time, pool wait, scheduler lag, age of the oldest pending record and actual throughput before scaling.

Scale worker replicas, then raise per-queue limits only when downstream systems can tolerate it. A process has a shared slot budget across its registrations. Queue rate limits apply to starts. The API's per-process IP limiter and 100-job batches bound individual requests. Add per-project quotas and shared ingress limits for public deployments.

A single hot queue serializes starts. Partition independent work into queues and assign names with WORKER_QUEUES. Redis is single-primary. PostgreSQL is the main write bottleneck due to transitions, logs and leases. High-cardinality projects multiply heartbeat writes. Multiple schedulers duplicate repair scans. Watch lock contention before increasing replicas. Scale realtime behind sticky transport routing. Each gateway subscribes to Redis.

For multi-region use, assign each queue a home region with one writable database authority. Promote a replica only after fencing the old writer. Define data loss and restoration objectives. Independent regional schedulers cannot safely decide ownership during split brain without a coordinated authority.
