# HTTP reference

The Compose gateway serves Swagger UI at /docs/ and the generated OpenAPI document at /api/v1/openapi.json. Import [the Postman collection](QueueForge.postman_collection.json) and set baseUrl, projectId, id and a private apiKey variable. For session-only operations remove the Authorization header. Regenerate the collection with node docs/postman.mjs after pnpm build.

Use JSON under /api/v1. Success responses contain data. Errors contain error and generally a requestId, also sent as X-Request-Id. Creation returns 201, actions return 200. Validation returns 400, authentication 401, insufficient access 403, missing records 404, conflicts 409, oversized requests 413 and rate limits 429. Use GET /ready for a database and Redis round trip. GET /health checks HTTP liveness.

## Sessions and authorization

1. POST /auth/register or /auth/login with email and password. Passwords require at least eight characters and at most 72 bytes.
2. POST /projects with a name. GET /projects lists memberships. Supply X-Project-Id on project routes when using session cookies.
3. POST /api-keys with a name, scopes and optional ISO expires time. Store the one-time apiKey response on the server. Use Authorization with a Bearer key. The key binds the project. A conflicting header is rejected.
4. POST /auth/refresh rotates both cookies. POST /auth/logout invalidates the session. List and remove other sessions at /auth/sessions.

| Principal | Permissions |
| --- | --- |
| Viewer | Project data and logs |
| Developer | Viewer plus jobs, schedules, queue operations and keys |
| Admin | Developer plus project edits, destructive retention actions, worker drain, audit, stack traces and scoped metrics |
| Owner | Admin plus membership changes |
| API key | Explicit subset of read, jobs, queues and schedules |

## Jobs

```bash
curl "$BASE_URL/jobs" -H "Authorization: Bearer $QUEUEFORGE_API_KEY" \
  -H 'Content-Type: application/json' -H 'Idempotency-Key: welcome-42' \
  -d '{"queue":"default","name":"process-data","payload":{"values":[2,4,6]},"priority":2,"maxAttempts":3,"backoff":{"type":"exponential","delay":1000}}'
```

Use delay in milliseconds or scheduledAt as an ISO instant. Priority runs from 1 critical to 5 background. Supply up to 100 jobs under jobs at /jobs/bulk. A batch key derives one key per array index. Keep ordering stable across retries. The HTTP limit is 1 MiB, and payload and metadata objects are each capped at 65,536 serialized characters.

GET /jobs and /dead-letters return items and next. Send next as cursor. Filters include q, status, queue name, worker ID, priority, ISO from and to, limit 1–100, sort (seq, createdAt, duration, priority) and direction (asc or desc). Use stable seq sorting for exports. Fetch /jobs/{id} for payload, result and error. Append /history, /attempts or /logs for details. GET /logs accepts q, queue, level and a numeric cursor. Pass the last log ID for the previous 100 records.

POST /jobs/{id}/cancel optionally accepts reason. POST /jobs/{id}/replay accepts a replacement payload. Use /dead-letters/replay-bulk with ids and a batch key for up to 100 replays. Batch replay can partially succeed. Retry with the same idempotency key. PATCH priority and reschedule before claim. Queue drain requires a paused queue and cancels up to 100 per call. Stop producers during maintenance.

## Recurrence and monitoring

POST /schedules/preview with a job name, queue, payload and either cron or intervalMs. Optional fields include timezone, start, end, limit, policy (once, skip or catch-up) and catchUp (1–50). Submit the same object to /schedules. Use GET /schedules/{id} for the latest 100 occurrences and the next five due dates.

The six analytics routes return a shared snapshot with optional ISO from and to and an optional queueId. Time filters apply to job creation for summary and distribution. Percentiles interpolate retained last attempt durations. Wait includes intentional delay from creation until first claim. End-to-end spans creation to terminal state. Success and failure divide completed or dead by their sum. Dead-letter and retry rates divide dead or multiply claimed jobs by all submitted jobs. Throughput counts completed and failed attempts by end time divided by window seconds or minutes. Cancelled attempts are excluded. Scheduler lag measures the oldest overdue delayed or retry promotion. Worker utilization sums sampled active slots over advertised slots. Queue saturation divides active jobs by concurrency. Queue history shows up to 120 recent samples. Worker history aggregates a maximum of 120 sampled minutes.

GET /metrics uses an admin session for a project snapshot. Internal Compose port 9091 exposes aggregate Prometheus gauges for retained records and process metrics. Keep this listener private. Grafana reads the managed Prometheus data source.
