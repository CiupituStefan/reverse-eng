import { expect, test } from "@playwright/test";

test("antete de securitate și CSP cu nonce", async ({ request }) => {
  const res = await request.get("/login");
  const csp = res.headers()["content-security-policy"] ?? "";
  expect(csp).toContain("default-src 'self'");
  expect(csp).toMatch(/script-src 'self' 'nonce-[^']+'/);
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain("object-src 'none'");
  expect(res.headers()["x-frame-options"]).toBe("DENY");
  expect(res.headers()["x-content-type-options"]).toBe("nosniff");
  expect(res.headers()["x-powered-by"]).toBeUndefined();
});

test("nicio încălcare CSP la încărcarea paginilor", async ({ page }) => {
  const violations: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text());
  });
  for (const path of ["/", "/devices", "/geofences", "/settings"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
  }
  expect(violations).toEqual([]);
});

test("cererile care modifică date trimit X-CSRF-Token", async ({ page }) => {
  await page.goto("/notifications");
  const reqPromise = page.waitForRequest((r) => r.method() === "POST" && r.url().includes("/api/v1/notifications/read-all"));
  const btn = page.getByRole("button", { name: "Marchează toate ca citite" });
  await expect(btn).toBeVisible();
  test.skip(await btn.isDisabled(), "nicio notificare necitită de marcat");
  await btn.click();
  const req = await reqPromise;
  expect(req.headers()["x-csrf-token"]).toBeTruthy();
});
