import { run } from "../client.js";
await run("webhooks", "deliver-webhook", {
  event: "account.created",
  accountId: "sample",
});
