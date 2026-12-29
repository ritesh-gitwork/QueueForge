# 004 · Avoid cyclic waits during projection and submission

Accepted after the retry benchmark exposed a PostgreSQL deadlock. The dispatcher held a job lock and waited for another job while completion and claim transactions waited on queue and job rows. PostgreSQL aborted one participant and subsequent polls recovered the work.

Claims take a queue lock compatible with concurrent foreign key references. Dispatchers skip locked jobs, retaining their events. They remove events for missing jobs only after a separate visibility check. Slow transactions can delay projection of the corresponding job, while unrelated entries in the batch still make progress.

Overlapping keyed submissions also need a consistent lock order. Before inserting a batch, take its distinct advisory locks in numeric order using PostgreSQL's hash of each project and key. Preserve submission order for insertion and responses. A collision can serialize unrelated keys. The full project and key pair still determines identity in the database.

See [coordination details](../distributed-locking.md) and [integration tests](../../tests/integration/system.test.ts).
