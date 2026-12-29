# Architecture

```mermaid
flowchart LR
  Browser --> Nginx
  Nginx --> Dashboard
  Nginx --> API
  Nginx --> Gateway
  SDK --> API
  API --> PG[(PostgreSQL)]
  Scheduler <--> PG
  Scheduler --> Redis[(Redis)]
  Worker <--> Redis
  Worker <--> PG
  Recovery <--> PG
  Redis --> Gateway
  Gateway --> PG
  Worker --> Mailpit
  Worker --> Receiver
  Receiver --> PG
  Prometheus --> API
  Grafana --> Prometheus
```

The API authenticates session cookies or project keys. PostgreSQL stores queue configuration, identity, jobs, outbox and history. Redis offers ordered discovery and transient fan-out. Scheduler processes dispatch pending state, rebuild projections, advance due jobs and materialize occurrences. Recovery processes monitor expired leases, heartbeats, metrics and retention.

## Worker sequence

```mermaid
sequenceDiagram
 participant W as Worker
 participant P as PostgreSQL
 participant R as Redis
 W->>P: Lock queue and check capacity
 W->>R: Lua pop ready or aged member
 W->>P: Verify waiting and due, create attempt, commit lease
 loop While handler runs
 W->>P: Renew current token or abort
 W->>P: Persist progress and logs
 end
 W->>P: Lock job, verify token and deadline
 W->>P: Commit result, attempt, transition and outbox
```

A worker may lose the response to its commit. Recovery consults committed state. Do not infer success from the disappearance of a Redis member.
