import { run } from "../client.js";
await run("emails", "send-email", {
  to: "demo@example.com",
  subject: "Welcome to QueueForge",
});
