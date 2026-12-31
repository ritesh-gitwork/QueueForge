import { test, expect } from "@playwright/test";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

test("browser workers execute, retry, schedule and isolate job data", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (r.url().includes("/api/")) errors.push(r.url());
  });
  await page.goto("./");
  const row = (name: string) =>
    page.locator("tbody tr").filter({ hasText: name });
  await expect(row("simulate-failure").locator(".COMPLETED")).toBeVisible();
  await expect(row("simulate-failure")).toContainText("2 / 3");
  await expect(row("permanent-failure").locator(".DEAD")).toBeVisible();
  await expect(row("cpu-task").locator(".COMPLETED")).toBeVisible();
  await expect(row("process-data").locator(".COMPLETED")).toHaveCount(2);
  await row("process-data").first().getByRole("button").click();
  const modal = page.getByRole("dialog");
  await modal.getByRole("button", { name: "Result", exact: true }).click();
  await expect(modal.locator("pre")).toContainText('"mean": 32');
  await modal.getByRole("button", { name: "Close" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel("Filter jobs").selectOption("Dead letters");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  expect(
    await page.evaluate(() => document.body.scrollWidth),
  ).toBeLessThanOrEqual(390);
  expect(errors).toEqual([]);
});

test("pause, validate, enqueue, cancel and replay with corrected input", async ({
  page,
}) => {
  await page.goto("./");
  page.on("dialog", (d) => d.accept());
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Clear jobs").click();
  await button("Pause queue").click();
  await button("Create job").click();
  const modal = page.getByRole("dialog");
  await modal.getByLabel("Handler").selectOption("long-running");
  await modal.getByLabel("JSON payload").fill('{"ms":0}');
  await button("Submit job").click();
  await expect(modal.getByRole("alert")).toBeVisible();
  await modal.getByLabel("JSON payload").fill('{"ms":30000}');
  await button("Submit job").click();
  await expect(modal.locator(".bar .WAITING")).toBeVisible();
  await button("Close").click();
  await button("Resume queue").click();
  await expect(page.locator("tbody .ACTIVE")).toBeVisible();
  await page.locator("tbody button").click();
  await button("Cancel job").click();
  await expect(page.locator("tbody .CANCELLED")).toHaveCount(1);
  await button("Replay job").click();
  await modal.getByLabel("JSON payload").fill('{"ms":300}');
  await button("Submit replay").click();
  await expect(modal.locator(".bar .COMPLETED")).toBeVisible();
  await expect(modal.getByText(/Replayed from/)).toBeVisible();
  await expect(page.locator("tbody tr")).toHaveCount(2);
});

test("offline file runs from disk without network access", async ({
  page,
  context,
}) => {
  await context.setOffline(true);
  const file = resolve("apps/dashboard/demo/dist/QueueForge.html");
  if (process.env.CI) {
    await page.goto(pathToFileURL(file).href);
  } else {
    // Managed desktop browsers can prohibit file: navigation. Serve only the
    // document bytes from disk through Playwright with all networking offline.
    const documentUrl = "https://offline.invalid/QueueForge.html";
    await page.route(documentUrl, (route) =>
      route.fulfill({ path: file, contentType: "text/html; charset=utf-8" }),
    );
    await page.goto(documentUrl);
  }
  await expect(page.locator("tbody .COMPLETED").first()).toBeVisible();
  await expect(page.locator("tbody tr")).toHaveCount(6);
});
