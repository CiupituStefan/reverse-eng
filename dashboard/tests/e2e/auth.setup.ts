import { expect, test as setup } from "@playwright/test";
import { ADMIN_EMAIL, ADMIN_PASSWORD, login, mockReset } from "./helpers";

setup("autentificare administrator", async ({ page, request }) => {
  expect(ADMIN_EMAIL, "Set E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD (or E2E_MOCK=1)").not.toBe("");
  expect(ADMIN_PASSWORD).not.toBe("");
  await mockReset(request);
  await login(page);
  await page.context().storageState({ path: "tests/e2e/.auth/admin.json" });
});
