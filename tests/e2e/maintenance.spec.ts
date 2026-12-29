import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";

test("edit a queue, manage pending jobs, drain a worker and update project access", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(110000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => dialog.accept());
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const visit = (name: string) =>
    page.getByRole("link", { name, exact: true }).click();
  const modal = page.getByRole("dialog");
  const account = () => ({
    email: randomUUID() + "@example.com",
    password: randomUUID(),
  });
  const guest = account();
  const register = "/api/v1/auth/register";
  const invited = await browser.newContext({ baseURL });
  try {
    expect(
      (await invited.request.post(register, { data: guest })).status(),
    ).toBe(201);
    expect(
      (await page.request.post(register, { data: account() })).status(),
    ).toBe(201);
    const project = (
      await (
        await page.request.post("/api/v1/projects", {
          data: { name: "Operations" },
        })
      ).json()
    ).data;
    const headers = { "X-Project-Id": project.id };
    const post = async (path: string, data: object) => {
      const response = await page.request.post("/api/v1" + path, {
        headers,
        data,
      });
      expect(response.ok()).toBeTruthy();
      return (await response.json()).data;
    };
    const queue = await post("/queues", { name: "staging" });
    await post("/queues/" + queue.id + "/pause", {});
    await post("/jobs/bulk", {
      jobs: ["process-data", "generate-report"].map((name) => ({
        queue: queue.name,
        name,
        payload: {},
      })),
    });
    await page.goto("/");
    await visit("Queues");
    await button("Table view").click();
    await button("Inspect").click();
    await modal.getByLabel("Concurrency").fill("4");
    await button("Save changes").click();
    await expect(page.getByText(/4 slots/)).toBeVisible();
    await button("Card view").click();

    await visit("Jobs");
    await button("process-data").click();
    await modal.getByLabel("Change priority").selectOption("1");
    await expect(modal).toBeHidden();
    await button("process-data").click();
    await expect(modal.getByLabel("Change priority")).toHaveValue("1");
    await modal.locator("input[name=at]").fill("2099-01-01T00:00");
    await button("Reschedule").click();
    await expect(modal).toBeHidden();
    await page.getByLabel("Priority", { exact: true }).selectOption("1");
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await expect(page.locator("tbody .DELAYED")).toBeVisible();
    await button("Pause updates").click();
    const downloaded = page.waitForEvent("download");
    await button("Export page").click();
    expect((await downloaded).suggestedFilename()).toBe("queueforge.json");
    await button("Resume updates").click();
    await page.getByLabel("Priority", { exact: true }).selectOption("");
    await expect(page.locator("tbody tr")).toHaveCount(2);
    await page.getByLabel("Select all").check();
    await button("Cancel selected").click();
    await expect(page.locator("tbody .CANCELLED")).toHaveCount(2);
    await visit("Workers");
    const worker = page
      .locator("section")
      .filter({ hasText: "Inspect worker" })
      .first();
    await worker.getByRole("button", { name: "Inspect worker" }).click();
    const id = await modal.locator("code").first().innerText();
    const draining = async () => {
      const response = await page.request.get("/api/v1/workers", { headers });
      return (await response.json()).data.find(
        (w: { id: string }) => w.id === id,
      )?.draining;
    };
    await button("Drain worker").click();
    await expect.poll(draining).toBe(true);
    await expect(modal).toBeHidden();
    await page
      .locator("section.panel")
      .filter({ hasText: id.slice(0, 12) })
      .getByRole("button", { name: "Inspect worker" })
      .click();
    await button("Resume worker").click();
    await expect.poll(draining).toBe(false);
    await visit("Team");
    await page.getByLabel("Registered email").fill(guest.email);
    await button("Save member").click();
    const access = async () =>
      (await invited.request.get("/api/v1/queues", { headers })).status();
    await expect.poll(access).toBe(200);
    await button("Remove").click();
    await expect.poll(access).toBe(403);
    await visit("Settings");
    await page.locator('form input[name="name"]').fill("Release queue");
    await button("Save settings").click();
    await expect(page.locator(".picker strong")).toHaveText("Release queue");
    await page.reload();
    await expect(page.locator(".picker strong")).toHaveText("Release queue");
    expect(errors).toEqual([]);
  } finally {
    await invited.close();
  }
});
