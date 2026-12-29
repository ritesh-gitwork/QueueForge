import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { QueueForge } from "../../packages/sdk/src/index.js";

test("SDK subscriptions, role boundaries and queue maintenance", async ({
  browser,
  baseURL,
}) => {
  const owned = await browser.newContext({ baseURL }),
    invited = await browser.newContext({ baseURL });
  let close: (() => void) | undefined;
  try {
    const api = "/api/v1";
    const account = () => ({
      email: randomUUID() + "@example.com",
      password: randomUUID(),
    });
    const member = account();
    const user = await invited.request.post(api + "/auth/register", {
      data: member,
    });
    expect(user.status()).toBe(201);
    expect(
      (
        await owned.request.post(api + "/auth/register", { data: account() })
      ).status(),
    ).toBe(201);
    const project = (
      await (
        await owned.request.post(api + "/projects", {
          data: { name: "Maintenance" },
        })
      ).json()
    ).data;
    const headers = { "X-Project-Id": project.id };
    expect(
      (await invited.request.get(api + "/logs", { headers })).status(),
    ).toBe(403);
    const grant = await owned.request.post(api + "/team", {
      headers,
      data: { email: member.email, role: "VIEWER" },
    });
    expect(grant.status()).toBe(200);
    expect(
      (await invited.request.get(api + "/queues", { headers })).status(),
    ).toBe(200);
    expect(
      (
        await invited.request.post(api + "/queues", {
          headers,
          data: { name: "forbidden" },
        })
      ).status(),
    ).toBe(403);
    const keys = await owned.request.post(api + "/api-keys", {
      headers,
      data: {
        name: "Maintenance",
        scopes: ["jobs", "queues", "read", "schedules"],
      },
    });
    const { id, apiKey } = (await keys.json()).data;
    const client = new QueueForge({ apiKey, baseUrl: baseURL + api });
    const events: string[] = [];
    close = client.subscribe((event) => events.push(event.type));
    const queue = await client.queues.create({ name: "maintenance", rate: 2 });
    await client.queues.pause(queue.id);
    await expect
      .poll(() => events.length, { timeout: 16000 })
      .toBeGreaterThan(0);
    const job = await client.jobs.add({
      queue: queue.name,
      name: "process-data",
      payload: {},
      idempotencyKey: "maintenance",
    });
    await expect.poll(() => events.includes("job.created")).toBeTruthy();
    expect((await client.queues.stats(queue.id)).WAITING).toBe(1);
    expect((await client.queues.drain(queue.id)).drained).toBe(1);
    expect((await client.jobs.get(job.id)).status).toBe("CANCELLED");
    await client.queues.resume(queue.id);
    const schedule = await client.schedules.create({
      name: "process-data",
      queue: queue.name,
      payload: {},
      cron: "0 0 * * *",
      timezone: "UTC",
    });
    await client.schedules.pause(schedule.id);
    const run = await client.schedules.run(schedule.id);
    expect((await client.jobs.wait(run.id, { timeout: 18000 })).status).toBe(
      "COMPLETED",
    );
    await client.schedules.resume(schedule.id);
    await client.schedules.delete(schedule.id);
    const denied = await invited.request.get(api + "/audit", { headers });
    expect(denied.status()).toBe(403);
    const records = await owned.request.get(api + "/audit", { headers });
    expect((await records.json()).data.length).toBeGreaterThan(5);
    await owned.request.delete(api + "/api-keys/" + id, { headers, data: {} });
    await expect(client.queues.list()).rejects.toMatchObject({ status: 401 });
  } finally {
    close?.();
    await owned.close();
    await invited.close();
  }
});
