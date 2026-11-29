import { expect, test } from "@playwright/test";

test("prezentarea generală afișează contoare și starea sistemului", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Prezentare generală" })).toBeVisible();
  for (const label of ["Total dispozitive", "Active", "Online acum", "Revocate", "Alerte necitite"]) {
    await expect(page.getByText(label, { exact: true })).toBeVisible();
  }
  await expect(page.getByText("Starea sistemului")).toBeVisible();
  await expect(page.getByText("Bază de date")).toBeVisible();
  await expect(page.getByText("Funcțional").first()).toBeVisible();
});

test("navigarea principală funcționează", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Navigare principală" });
  await nav.getByRole("link", { name: "Dispozitive" }).click();
  await expect(page.getByRole("heading", { name: "Dispozitive", exact: true })).toBeVisible();
  await nav.getByRole("link", { name: "Jurnal de audit" }).click();
  await expect(page.getByRole("heading", { name: "Jurnal de audit" })).toBeVisible();
});

test("comutare temă întunecată", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("radio", { name: "Temă întunecată" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.getByRole("radio", { name: "Temă luminoasă" }).click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
});

test("layout mobil 375px fără scroll orizontal", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  for (const path of ["/", "/devices", "/settings"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `overflow on ${path}`).toBeLessThanOrEqual(1);
  }
  await page.getByRole("button", { name: "Deschide meniul" }).click();
  await expect(page.getByRole("dialog", { name: "Meniu" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Meniu" })).toBeHidden();
});
