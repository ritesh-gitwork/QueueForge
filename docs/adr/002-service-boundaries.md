# 002 · Separate worker, clock, recovery and gateway

Accepted. HTTP handlers never run submitted code. Worker binaries carry a trusted registry. CPU work uses a bounded thread and fixed source. Queue subscribers filter by name across projects. A shared worker has one logical registration per served project. Draining a registration only affects that project.

Run scheduling and recovery as independent loops. Row locks and unique occurrence keys remove the need for a permanent leader. Socket.IO events are hints carrying identifiers. Re-fetch authorized resources after reconnect. Loss of a notification must never invalidate a job.
