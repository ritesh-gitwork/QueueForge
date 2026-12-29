# Retry budget

The first claim is attempt 1. maxAttempts includes that claim. Every failed or expired attempt consumes one slot. A PermanentError, exhausted budget or more stalls than MAX_STALLS ends in DEAD. Unknown handler names and invalid handler schemas are permanent. Transient handler errors and timeouts retry.

| Strategy | Delay before applying the cap |
| --- | --- |
| fixed | base |
| linear | base × attempt |
| exponential | base × 2^(attempt − 1) |
| jitter | uniform in the upper half of the capped exponential interval |

All values use milliseconds. Jitter rounds down. A 1,000 ms exponential base yields 1, 2, 4 and 8 second waits before the default 60 second cap. The queue default uses jitter to spread synchronized failures. Explicit zero delay allows immediate promotion on the next tick.

The worker writes the failure, attempt end and next time together. The outbox refreshes qf:due. A scheduler locks the due job and returns it to WAITING. The queue pause and concurrency rules apply to every retry. For replay, supply a stable submission key per intended new execution. A second deliberate replay uses a different key. To deduplicate a logical payment across replays, use a domain operation ID instead of the new job UUID.
