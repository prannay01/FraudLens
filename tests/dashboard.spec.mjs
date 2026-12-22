import { test, expect } from "@playwright/test";

test("score payments, upload a batch, export, inspect history and compare models", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByText("Demo data")).toBeVisible();
  await page.getByRole("button", { name: "Check payment" }).click();
  await page.getByLabel("Amount", { exact: true }).fill("5000000");
  await page.getByText("Analyze payment").click();
  await expect(page.getByText("What influenced the score?")).toBeVisible();
  await page.getByLabel("Close").click();
  await page.getByText("Upload CSV").click();
  await page.getByLabel("Choose CSV").setInputFiles("public/sample.csv");
  await page.getByText("Analyze CSV").click();
  await expect(page.getByText("PaySim", { exact: true })).toBeVisible();
  await page.getByLabel("Risk level").selectOption("High");
  const download = page.waitForEvent("download");
  await page.getByText("Export CSV").click();
  expect((await download).suggestedFilename()).toBe("fraudlens-results.csv");
  await page.getByText("Scan history", { exact: true }).first().click();
  await expect(page.getByText(/403 payments/)).toBeVisible();
  await page.getByText("Model results", { exact: true }).first().click();
  await expect(page.getByText("CatBoost · Live")).toBeVisible();
});

test("mobile statement mode and invalid upload", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByText("Upload CSV").click();
  const input = page.getByLabel("Choose CSV");
  const upload = async (text) => {
    await input.setInputFiles({
      name: "test.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(text),
    });
    await page.getByText("Analyze CSV").click();
  };
  await upload("bad,data");
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    "headers",
  );
  await upload("Date,Debit,Credit,Transaction_ID\n2026-03-01,500,0,TX1");
  await expect(page.getByText(/Unusual amounts only/)).toBeVisible();
  expect(
    await page.evaluate(() => document.body.scrollWidth),
  ).toBeLessThanOrEqual(390);
});
