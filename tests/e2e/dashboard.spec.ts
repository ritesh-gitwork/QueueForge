import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
test("manage a project through the live dashboard", async ({ page }) => {
  page.setDefaultTimeout(12000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const btn = (name: string) =>
    page.getByRole("button", { name, exact: true }).last();
  const label = (s: string) => page.getByLabel(s, { exact: true }).last();
  const modal = page.getByRole("dialog");
  const email = randomUUID() + "@example.com",
    password = randomUUID();
  await page.goto("/");
  await btn("Create account").click();
  async function credentials() {
    await label("Email address").fill(email);
    await label("Password").fill(password);
  }
  await credentials();
  await btn("Create account").click();
  await label("Project name").fill("Live workspace");
  await btn("Create project").click();
  await expect(page.getByText("Live", { exact: true })).toBeVisible();
  await btn("Sign out").click();
  await credentials();
  await btn("Sign in").click();
  await page.getByRole("link", { name: "Queues", exact: true }).click();
  await btn("Create queue").click();
  await label("Queue name").fill("default");
  await modal.getByRole("button", { name: "Create queue" }).click();
  await expect(page.getByText("default", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Jobs", exact: true }).click();
  async function submit(name: string) {
    await btn("Create job").click();
    await modal.getByRole("combobox", { name: "Handler" }).selectOption(name);
    await btn("Submit job").click();
    await expect(modal).toBeHidden();
    await btn(name).click();
  }
  await submit("simulate-failure");
  await expect(modal.getByText("completed", { exact: true })).toBeVisible({
    timeout: 16000,
  });
  await modal.getByText("Execution logs").click();
  await expect(
    modal.locator("summary").filter({ hasText: "Simulated transient failure" }),
  ).toBeVisible();
  await btn("Close").click();
  await submit("permanent-failure");
  await expect(btn("Replay job")).toBeVisible({ timeout: 10000 });
  page.on("dialog", (dialog) =>
    dialog.accept(dialog.type() === "prompt" ? "Cancel from test" : undefined),
  );
  await btn("Replay job").click();
  await expect(btn("Inspect original failure")).toBeVisible();
  await btn("Close").click();
  await submit("long-running");
  await expect(modal.getByText("active", { exact: true })).toBeVisible({
    timeout: 10000,
  });
  await btn("Cancel job").click();
  await expect(
    page
      .locator("tr")
      .filter({ hasText: "long-running" })
      .getByText("cancelled", { exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Schedules" }).click();
  await btn("Create schedule").click();
  await btn("Continue to timing").click();
  await modal
    .getByRole("combobox", { name: "Frequency" })
    .selectOption("Interval");
  await label("Interval (ms)").fill("1200");
  await label("Execution limit").fill("1");
  await btn("Preview next five runs").click();
  await expect(modal.locator("code")).toHaveCount(1);
  await btn("Create schedule").click();
  await expect(page.getByText(/1 runs/)).toBeVisible({ timeout: 15000 });
  for (const name of [
    "Workers",
    "Live Logs",
    "Analytics",
    "System Health",
    "API Keys",
    "API Playground",
    "Documentation",
    "SDK Integration",
    "Team",
    "Audit Logs",
    "Settings",
    "Overview",
  ]) {
    await page.getByRole("link", { name, exact: true }).click();
    await expect(page.locator("main h1")).toHaveText(name);
  }
  await expect(page.getByText("Job distribution")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.body.scrollWidth),
  ).toBeLessThanOrEqual(390);
  expect(errors).toEqual([]);
});
