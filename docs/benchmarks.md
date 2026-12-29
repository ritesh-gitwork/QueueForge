# Local benchmark report

## Method

The machine exposed an AMD EPYC 9V74, five logical CPUs with a four-core cgroup quota and 32 GiB memory limit. Docker 29.9.2 ran rootless with the VFS storage driver. PostgreSQL 16 and Redis 7 with append-only persistence ran in containers. The two main tests used Node 24 containers, two schedulers, one recovery process, one API, five slots per worker and a queue with concurrency 100. k6 1.5.0 used ten virtual users against the internal HTTP API. Each iteration posted an individually keyed process-data job. Four setup requests created an isolated account, project, queue and key.

Acceptance is the k6 counter for HTTP 201 responses containing a job ID. The duration distribution is measured at submission. A separate PostgreSQL query verifies distinct keys, final states and attempt counts. The drain span is the interval from the earliest job creation to the latest terminal commit. Effective completion throughput divides completed jobs by that span. This includes idle time between submissions.

## Main runs

| Measurement | 1,000 jobs | 10,000 jobs |
| --- | ---: | ---: |
| Worker processes contributing completions | 2 | 5 |
| Accepted | 1,000 | 10,000 |
| Distinct keys | 1,000 | 10,000 |
| Completed | 1,000 | 10,000 |
| Dead / unfinished / extra attempts | 0 / 0 / 0 | 0 / 0 / 0 |
| HTTP errors including setup | 0 of 1,004 | 0 of 10,004 |
| Acceptance rate | 76.92/s | 20.76/s |
| Mean enqueue | 124.52 ms | 220.32 ms |
| Enqueue p50 / p95 / p99 | 78.30 / 359.31 / 1,020 ms | 80.85 / 910.34 / 2,240 ms |
| Drain span | 34.048 s | 479.732 s |
| Effective completion rate | 29.37/s | 20.84/s |
| Mean wait for first claim | 17.120 s | 0.367 s |
| Final attempt p50 / p95 / p99 | 15 / 55 / 238.62 ms | 21 / 91 / 309.08 ms |

The 1,000-job workload submitted without pacing. The 10,000-job workload slept 250 ms per iteration per VU to stay below the HTTP limiter. The second run overlapped browser tests, monitoring startup, builds and additional workloads on the same host. These runs do not isolate worker scaling or measure maximum sustainable capacity.

The larger run sampled up to 32.07% of one core and 334.35 MiB RSS on an individual worker. Samples are process-wide and shared across registrations. The first run's CPU samples used an incorrect unit conversion, subsequently fixed, and are excluded. Redis used 1.50 MiB with a 1.68 MiB lifetime peak near the end of the larger run. A database-wide sample then showed 130,932 commits, one rollback, zero deadlocks, 815 block reads and 5,233,814 buffer hits since statistics reset. These shared observations cannot be attributed solely to the load test.

## Functional load probes

The host development API used the same k6 script with separate development data services, one scheduler and one recovery process. One general worker and additional queue-specific processes supplied the listed concurrency. Additional processes used one-second heartbeats and six-second leases. Each worker allowed five slots. Runs overlapped the larger Compose workload.

| Scenario | Workers | Accepted / completed | Extra attempts | Span | Enqueue p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Mixed priorities | 1 | 100 / 100 | 0 | 10.170 s | 486.97 ms |
| Fail once, then retry | 5 | 100 / 100 | 100 | 11.961 s | 590.85 ms |
| Delay by 3 seconds | 10 | 100 / 100 | 0 | 11.900 s | 514.75 ms |
| SIGKILL during long-running work | 2 initially | 20 / 20 | 5 | 28.597 s | 298.52 ms |

All ten workers contributed to the delay run. Zero delayed jobs started before their persisted due time. The priority run exercises mixed traffic. The integration suite separately verifies order for a projected batch. In the crash run five leased attempts expired after the process was killed. Their second attempts started between 0.998 and 6.975 seconds after the expired attempts were marked failed. One surviving process completed all twenty jobs. Repeated attempts are observable, but these counts cannot detect arbitrary duplicated external effects.

## Retry regression

One deadlock occurred in the development database during the original retry probe. A scheduler transaction was rolled back, the polling loop retried and all 100 jobs finished. The separate 10,000-job database sample above describes a different PostgreSQL instance.

After [changing the lock strategy](adr/004-lock-order.md), two repeat runs each submitted 100 keyed jobs using ten virtual users, five workers, one scheduler and one recovery process against the development services. All five workers contributed to each run. PostgreSQL grouped all 200 jobs under COMPLETED with exactly two attempts each. The development database deadlock counter read zero immediately before the repeats and remained zero after both finished.

| Run | Accepted / completed | Extra attempts | HTTP errors | Drain span | Enqueue p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Retry repeat 1 | 100 / 100 | 100 | 0 of 104 | 43.733 s | 1.40 s |
| Retry repeat 2 | 100 / 100 | 100 | 0 of 104 | 25.095 s | 754.23 ms |

These were correctness checks after the cloud machine restarted. Host contention varied, so the durations cannot establish a performance improvement. The earlier 1,000 and 10,000 runs preceded these locking changes.

## Reproduce

Use a disposable Compose deployment and a fresh queue per run. With k6 on the host and the gateway running, use:

```sh
JOBS=1000 VUS=10 pnpm test:load
JOBS=10000 VUS=10 pnpm test:load
MODE=priority JOBS=100 pnpm test:load
MODE=delayed JOBS=100 pnpm test:load
MODE=retry JOBS=100 pnpm test:load
docker compose exec -T postgres psql -U forge -v project=PROJECT_UUID < tests/performance/report.sql
```

Replace PROJECT_UUID with the ID printed by k6. Repeat the query until unfinished reaches zero or investigate pending records. The matrix wrapper uses the internal API and scales workers. Its crash mode deliberately kills and restarts one worker, so use it only on an isolated deployment. The recorded crash probe instead kept the killed worker down. The wrapper was syntax-checked. The optional 100,000-submission run has not been executed.

```sh
QUEUEFORGE_BENCH_PROJECT=disposable WORKERS='1 5 10' \
  MODES='normal priority delayed retry crash' JOBS=100 \
  bash tests/performance/matrix.sh
# Optional stress run on suitably sized disposable infrastructure
JOBS=100000 VUS=10 pnpm test:load
```
