# Redis projections

| Key | Type | Value or ordering |
| --- | --- | --- |
| qf:ready:{queueId} | sorted set | priority 1 through 5, then padded sequence and ID |
| qf:age:{queueId} | sorted set | scheduled time in epoch milliseconds |
| qf:due | sorted set | delayed and retrying jobs by UTC epoch milliseconds |
| qf:worker:{workerId} | expiring string | latest presence hint |
| qf:events | Pub/Sub | project ID, event type, resource ID |

Each member is a 20-character decimal sequence, colon and UUID. Lexicographic ties avoid losing precision by combining priority with a large sequence. A Lua projection removes all former memberships before adding the ones required now. The claim script selects the oldest eligible aged entry or the smallest priority, then removes both ready memberships. Set agingMs to zero to disable promotion by age. FIFO applies among indexed equally eligible members. Concurrent publication and index repair can change visibility order.

Redis insert, removal and first-element selection cost O(log n) or less. Due scans cost O(log n + batch). Repair uses batches of 200 pending records and advances a local sequence cursor. Total storage is O(pending jobs + workers). The Lua scripts span multiple keys and assume standalone Redis or a single primary. Redis Cluster would require shared hash slots or per-shard due indexes. Never use a keyspace scan for normal scheduling.
