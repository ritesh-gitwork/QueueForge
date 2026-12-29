-- psql -v project=... -f tests/performance/report.sql
WITH cohort AS (
 SELECT j.*, a."startedAt" AS first_claim
 FROM "Job" j LEFT JOIN "JobAttempt" a ON a."jobId"=j.id AND a.number=1
 WHERE j."projectId"=:'project'
)
SELECT count(*) AS jobs, count(DISTINCT "idempotencyKey") AS unique_keys,
 count(*) FILTER(WHERE status='COMPLETED') AS completed,
 count(*) FILTER(WHERE status='DEAD') AS dead,
 count(*) FILTER(WHERE "completedAt" IS NULL) AS unfinished,
 sum(greatest("attemptsMade"-1,0)) AS extra_attempts,
 count(DISTINCT "workerId") AS final_workers,
 extract(epoch FROM max("completedAt")-min("createdAt")) AS span_seconds,
 avg(extract(epoch FROM first_claim-"createdAt")) AS avg_wait_seconds,
 percentile_cont(array[0.5,0.95,0.99]) within group(order by duration) AS duration_ms
FROM cohort;
SELECT max(h.cpu) AS max_sampled_process_cpu_percent, max(h.memory) AS max_sampled_rss_mib
FROM "WorkerHeartbeat" h JOIN "Worker" w ON w.id=h."workerId"
WHERE w."projectId"=:'project';
