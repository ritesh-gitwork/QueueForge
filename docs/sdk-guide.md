# TypeScript SDK

Build from the repository root with `pnpm --filter @queueforge/sdk build`. From a separate Node 22.13+ or 24 application, install the resulting local package with `pnpm add /path/to/QueueForge/packages/sdk`. No registry publication is needed.

Generate a key with jobs and read scopes. Create the default queue in the dashboard or grant the queues scope and call client.queues.create once.

```ts
import { QueueForge } from '@queueforge/sdk'

const client = new QueueForge({
  baseUrl: 'http://localhost:8090/api/v1',
  apiKey: process.env.QUEUEFORGE_API_KEY!,
  timeout: 10000
})
const unsubscribe = client.subscribe(({type, id}) => console.log(type, id))
try {
  const job = await client.jobs.add({
    queue: 'default',
    name: 'process-data',
    payload: { values: [2, 4, 6] },
    delay: 500,
    priority: 2,
    idempotencyKey: 'stats:batch-42',
    maxAttempts: 3,
    backoff: {type: 'jitter', delay: 1000}
  })
  const outcome = await client.jobs.wait(job.id, {timeout: 30000})
  console.log(outcome.status, outcome.result)
} finally {
  unsubscribe()
}
```

The API key selects a project. Do not ship a privileged key in a browser bundle. For direct development URLs use http://localhost:4000/api/v1 and pass realtimeUrl http://localhost:4001. Compose proxies both transports on port 8090.

Job methods accept an optional options object with signal and timeout. The client retries reads and explicitly keyed submissions up to twice for transient network or server errors. QueueForgeError exposes status and requestId. The total timeout covers the retries. Client cancellation stops waiting. To stop execution call jobs.cancel. Polling resolves for COMPLETED, DEAD or CANCELLED. Always check status. Real-time messages are change hints and may repeat. Fetch the job to read the authoritative version.

```ts
const schedule = await client.schedules.create({
  name: 'generate-report',
  queue: 'default',
  payload: {},
  cron: '0 9 * * 1-5',
  timezone: 'America/New_York',
  policy: 'once'
})
await client.schedules.pause(schedule.id)
await client.schedules.run(schedule.id)
console.log(await client.queues.stats((await client.queues.list())[0].id))
```

Use the schedules scope for this example. Run examples from the repository root with pnpm exec tsx examples/email-service/index.ts. Also see image-processing, report-generator and webhook-processor. Those examples provision missing queues, requiring read, jobs and queues scopes. File examples use exclusive writes. Supply OPERATION_ID to make a repeat submission use the same key.

## Trusted handler registration

Add reviewed handlers to apps/worker/handlers.ts and deploy the registry on every subscriber. A context exposes id, projectId, data, attempt, signal, log and updateProgress. Validate data before use. Check signal before side effects and pass it to cancellable I/O. Use PermanentError for invalid inputs. Never evaluate a payload. The demo webhook uses the job UUID as Idempotency-Key. Its receiver inserts a primary-keyed receipt with ON CONFLICT DO NOTHING. The deduplicated insert must be the effect itself or atomic with that effect.

## Verify an installed package

Start the full Compose stack first. This smoke test creates a local account and a new project, submits a batch in both directions and checks two scheduled executions and their analytics. It revokes its temporary project key and leaves the test data available for inspection. Run from the repository root.

```sh
pnpm --filter @queueforge/sdk build
consumer=$(mktemp -d)
pnpm --filter @queueforge/sdk pack --pack-destination "$consumer"
cp tests/smoke/packed-sdk.mjs "$consumer/"
(
  cd "$consumer"
  printf '%s\n' '{"name":"consumer","private":true,"type":"module"}' > package.json
  pnpm add --ignore-scripts ./queueforge-sdk-0.1.0.tgz
  node packed-sdk.mjs
)
```

The tarball contains JavaScript, TypeScript declarations, the package manifest and the license. Keep the tarball private unless you have permission to distribute it.
