import { expect, test } from "@playwright/test";
import { ADMIN_EMAIL, login } from "./helpers";

test.describe("autentificare", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("pagină protejată → redirecționare la /login", async ({ page }) => {
    await page.goto("/devices");
    await expect(page).toHaveURL(/\/login\?next=%2Fdevices/);
    await expect(page.getByRole("button", { name: "Autentificare" })).toBeVisible();
  });

  test("parolă greșită afișează eroare", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("E-mail").fill(ADMIN_EMAIL);
    await page.getByLabel("Parolă").fill("parola-gresita-xyz");
    await page.getByRole("button", { name: "Autentificare" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "incorecte" })).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test("login, cookie-uri httpOnly, fără tokenuri în storage, logout", async ({ page, context }) => {
    await login(page);
    const cookies = await context.cookies();
    const at = cookies.find((c) => c.name === "custos_at");
    const rt = cookies.find((c) => c.name === "custos_rt");
    const csrf = cookies.find((c) => c.name === "custos_csrf");
    expect(at?.httpOnly).toBe(true);
    expect(rt?.httpOnly).toBe(true);
    expect(csrf?.httpOnly).toBe(false);
    const storage = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
    expect(storage).not.toContain(at!.value);
    expect(storage).not.toContain(rt!.value);

    await page.getByRole("button", { name: "Deconectare" }).first().click();
    await expect(page).toHaveURL(/\/login/);
    await page.goto("/");
    await expect(page).toHaveURL(/\/login/);
  });

  test("redirecționarea după login respectă ?next= doar pentru căi interne", async ({ page }) => {
    await page.goto("/login?next=//evil.example.com");
    await login(page);
    await expect(page).toHaveURL(/localhost:\d+\/$/);
  });
});
