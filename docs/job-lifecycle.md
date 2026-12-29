# Lifecycle

```mermaid
stateDiagram-v2
 [*] --> DELAYED
 [*] --> WAITING
 DELAYED --> WAITING
 WAITING --> DELAYED
 WAITING --> ACTIVE
 ACTIVE --> COMPLETED
 ACTIVE --> FAILED
 FAILED --> RETRYING
 FAILED --> DEAD
 RETRYING --> WAITING
 RETRYING --> DELAYED
 ACTIVE --> CANCEL_REQUESTED
 CANCEL_REQUESTED --> CANCELLED
 WAITING --> CANCELLED
 DELAYED --> CANCELLED
 RETRYING --> CANCELLED
```

FAILED is recorded inside the same transaction that decides DEAD or RETRYING. It is visible in history. Attempt rows preserve the failed outcome. Rescheduling and priority edits lock pending jobs. Transition rows also record same-state edits and their reasons. A manual retry creates a new linked job with a fresh budget. The original DEAD job remains inspectable through retention.

An active cancellation requests an abort. The worker checks status during renewal, signals the handler and records cancellation upon return. A lost lease during cancellation moves to CANCELLED when recovery retires that attempt. The old process can no longer write the job. SMTP or remote effects may have occurred before interruption. Reconcile with providers or issue application-specific compensation.
