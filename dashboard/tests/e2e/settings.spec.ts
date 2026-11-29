import { expect, test } from "@playwright/test";

test("setări: retenție salvată și restaurată", async ({ page }) => {
  await page.goto("/settings");
  const field = page.getByLabel("Activitate");
  await expect(field).not.toHaveValue("");
  const original = await field.inputValue();
  const changed = String(Number(original) === 100 ? 101 : 100);
  await field.fill(changed);
  await page.getByRole("button", { name: "Salvează setările" }).click();
  await expect(page.getByText("Setările au fost salvate.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Activitate")).toHaveValue(changed);
  await page.getByLabel("Activitate").fill(original);
  await page.getByRole("button", { name: "Salvează setările" }).click();
  await expect(page.getByText("Setările au fost salvate.").first()).toBeVisible();
});

test("setări: validare locală a parolei noi (min. 12)", async ({ page }) => {
  await page.goto("/settings");
  await page.getByLabel("Parola curentă").fill("orice-parola");
  await page.getByLabel("Parola nouă", { exact: true }).fill("scurta");
  await page.getByLabel("Confirmă parola nouă").fill("scurta");
  await page.getByRole("button", { name: "Schimbă parola" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "cel puțin 12" })).toBeVisible();
});

test("setări: sesiunea curentă este listată", async ({ page }) => {
  await page.goto("/settings");
  await expect(page.getByRole("table", { name: "Sesiuni active" }).getByText("Sesiunea curentă")).toBeVisible();
});

test("setări: configurarea 2FA arată QR și cheia (fără activare)", async ({ page }) => {
  await page.goto("/settings");
  const configure = page.getByRole("button", { name: "Configurează" });
  await expect(configure.or(page.getByRole("button", { name: "Dezactivează" }))).toBeVisible();
  test.skip(!(await configure.isVisible()), "2FA este deja activă pe acest cont");
  await configure.click();
  await expect(page.getByRole("img", { name: "Cod QR pentru aplicația de autentificare" })).toBeVisible();
  await expect(page.getByTestId("mfa-secret")).not.toBeEmpty();
  await page.getByRole("button", { name: "Anulează" }).click();
  await expect(configure).toBeVisible();
});
