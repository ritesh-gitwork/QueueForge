import { test, expect } from "@playwright/test";
test("live sandbox, handler results, API playground and key lifecycle", async ({
  page,
}) => {
  test.setTimeout(110000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true }).last();
  const visit = (name: string) =>
    page.getByRole("link", { name, exact: true }).click();
  await page.goto("/");
  await button("Explore live demo").click();
  await expect(page.locator("main h1")).toHaveText("Overview");
  await expect(page.getByText("Live", { exact: true })).toBeVisible();
  await visit("API Keys");
  await page.getByLabel("Key name").fill("Test app");
  await button("Generate key").click();
  await expect(page.locator("pre")).toHaveText(/^qf_/);
  await button("Dismiss").click();
  page.on("dialog", (d) => d.accept());
  await button("Revoke").click();
  await expect(button("Revoke")).toHaveCount(0);
  await visit("API Playground");
  await button("Send request").click();
  await expect(page.getByText(/Response 201/)).toBeVisible();
  await visit("Jobs");
  for (const name of [
    "send-email",
    "generate-report",
    "resize-image",
    "deliver-webhook",
    "cpu-task",
    "long-running",
    "cleanup",
    "simulate-failure",
  ]) {
    const row = page.locator("tbody tr").filter({ hasText: name });
    await expect(row.locator(".COMPLETED")).toBeVisible({ timeout: 40000 });
  }
  await button("generate-report").click();
  await page.getByText("Result", { exact: true }).click();
  await expect(button("Download report")).toBeVisible();
  await button("Close").click();
  await visit("Queues");
  await button("Pause").click();
  await button("Resume").click();
  await visit("Workers");
  await button("Inspect worker").click();
  await expect(page.getByText(/PID/)).toBeVisible();
  await button("Close").click();
  await visit("Live Logs");
  await expect(page.locator(".log summary").first()).toBeVisible();
  await visit("Overview");
  await page.keyboard.press("Control+k");
  await page.getByPlaceholder("Search pages, jobs or IDs…").fill("settings");
  await page.getByRole("dialog").getByText("Settings").click();
  await expect(page.locator("main h1")).toHaveText("Settings");
  expect(errors).toEqual([]);
});
