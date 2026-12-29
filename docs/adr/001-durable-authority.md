# 001 · PostgreSQL owns acceptance and acknowledgement

Accepted. A producer must be able to trust a successful submission even when Redis is down. Insert the job, transition and outbox together. Dispatchers use short locked batches and re-read the current job. Redis can lose an entry between pop and commit. A rotating PostgreSQL sweep repairs it.

Workers acquire a queue lock before spending capacity, then a job lock before changing its status. This serializes starts within a hot queue. The lease is a database deadline coupled to a fresh attempt UUID. A retry can repeat external effects. Prefer effect-level idempotency to promising exactly-once execution.
