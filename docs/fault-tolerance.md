# Failure playbook

| Interruption | Durable state | Next step |
| --- | --- | --- |
| Before submit commit | No accepted job | Retry with a stable key |
| Commit succeeded, response lost | Job and outbox present | Same key recovers original |
| Dispatcher dies before publish | Event remains | Next dispatcher claims it |
| Redis changed, dispatcher commit lost | Event remains | Rewrite from current job |
| Old event arrives late | Newer job version exists | Re-project current state, re-fetch on notification |
| Claim pop before rollback | Waiting row, possibly missing member | Reconciliation re-adds it |
| Claim committed before worker death | Leased attempt | Expire, record failed attempt, retry within budget |
| Worker partition | Lease may expire | Abort locally, reject stale result |
| Completion committed before response loss | Terminal or retrying state | Old token invalidated |
| Scheduler stops | Next due time remains | Apply missed policy at restart |
| Redis restarts empty | Durable jobs unchanged | Scheduler rebuilds pending sets |
| PostgreSQL unavailable | Starts and writes blocked | Reconnect, then recover expired leases |
| Gateway disconnect | Logs and transitions intact | Refresh snapshots and page older logs |

The disposable Compose test restarts scheduler and Redis, deletes one ready projection and stops PostgreSQL before resuming a paused queue. The integration suite separately kills an active worker using SIGKILL. Neither test models permanent loss of the PostgreSQL data volume. Practice backup restoration separately.
