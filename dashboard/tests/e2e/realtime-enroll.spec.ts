import { expect, test } from "@playwright/test";
import { MOCK } from "./helpers";

/**
 * Real backend only, opt-in (E2E_ALLOW_ENROLL=1): enrolls a synthetic test device through
 * the device API and expects the dashboard to show it live (socket.io), then deletes it.
 */
test("înrolare dispozitiv → apare live în listă și ca notificare", async ({ page }) => {
  test.skip(MOCK || process.env.E2E_ALLOW_ENROLL !== "1", "opt-in: E2E_ALLOW_ENROLL=1 pe un backend real de test");
  await page.goto("/devices");
  await expect(page.getByText("Live", { exact: true }).first()).toBeVisible({ timeout: 20_000 });

  const csrf = (await page.context().cookies()).find((c) => c.name === "custos_csrf")?.value ?? "";
  const pc = await (await page.request.post("/api/v1/pairing-codes", { headers: { "X-CSRF-Token": csrf }, data: { platform: "ANDROID" } })).json();
  const policy = await (await page.request.get("/api/v1/device/policy-text")).json();
  const name = `E2E live ${Date.now() % 100000}`;
  const res = await page.request.post("/api/v1/device/enroll", {
    data: {
      pairingCode: pc.code,
      platform: "ANDROID",
      deviceName: name,
      model: "Test",
      osVersion: "Android 15",
      agentVersion: "1.0.0",
      consent: { policyVersion: policy.policyVersion, acceptedBy: "E2E", acceptedAt: new Date().toISOString(), scopes: ["DEVICE_INFO"] },
    },
  });
  expect(res.status()).toBe(201);
  const { deviceId } = await res.json();

  // notification.created → toast + cache invalidation
  await expect(page.getByRole("status").filter({ hasText: /asociat|înrolat/i }).first()).toBeVisible({ timeout: 15_000 });

  await expect(page.getByRole("table", { name: "Dispozitive" }).getByRole("link", { name })).toBeVisible();

  await page.request.delete(`/api/v1/devices/${deviceId}?purge=true`, { headers: { "X-CSRF-Token": csrf } });
});
