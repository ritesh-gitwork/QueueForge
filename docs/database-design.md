# Durable model

```mermaid
erDiagram
 User ||--o{ Session : owns
 User ||--o{ ProjectMember : joins
 Project ||--o{ ProjectMember : grants
 Project ||--o{ ApiKey : scopes
 Project ||--o{ Queue : contains
 Project ||--o{ Worker : registers
 Project ||--o{ AuditLog : records
 Worker ||--o{ WorkerHeartbeat : samples
 Worker o|--o{ Job : lastClaim
 Queue ||--o{ QueueMetric : snapshots
 Queue ||--o{ Job : holds
 Queue ||--o{ Schedule : configures
 Schedule ||--o{ ScheduleOccurrence : emits
 ScheduleOccurrence o|--o| Job : creates
 Job ||--o{ JobAttempt : executes
 Job ||--o{ JobLog : logs
 Job ||--o{ JobStateTransition : changes
 Job ||--o| DeadLetter : exhausts
 Job ||--o{ OutboxEvent : projects
```

Queue and project form a composite job foreign key. The job sequence is a 64-bit serial represented by a string on the wire. The ready index uses fixed-width decimal encoding. Identity and state version serve different purposes. Only the attempt token authorizes renewal. The outbox and replay links use logical identifiers to tolerate cleanup. Occurrence history keeps due times after job deletion.

The queue/status/sequence index supports slot and backlog queries. Project/sequence supports pagination. Status with scheduledAt or leaseUntil supports recovery. Attempts are unique by job and number. Logs and history paginate by increasing serial IDs. Partial text matching and percentile aggregates can scan many rows. Profile with EXPLAIN ANALYZE on staging data before adding trigram indexes, time partitions or materialized rollups.

Terminal jobs become eligible after the queue retention window. Recovery removes up to 500 per minute and cascades to attempts, transitions, logs and dead letters. Worker samples last a day, queue samples 30 days. Demo cleanup removes demo-tagged logs older than a day. Define separate audit, offline registration and webhook receipt retention before shared deployment.
