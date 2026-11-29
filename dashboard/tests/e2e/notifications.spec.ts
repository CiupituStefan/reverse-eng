import { expect, test } from "@playwright/test";
import { MOCK, MOCK_API } from "./helpers";

test("filtru necitite și marcare ca citite", async ({ page }) => {
  await page.goto("/notifications");
  await expect(page.getByRole("heading", { name: "Notificări" })).toBeVisible();
  await page.getByRole("tab", { name: "Necitite" }).click();
  await expect(page).toHaveURL(/unread=1/);
  await expect(page.getByText(/^\d+ necitite$/)).toBeVisible();
  const markAll = page.getByRole("button", { name: "Marchează toate ca citite" });
  if (await markAll.isEnabled()) {
    await markAll.click();
    await expect(page.getByText("Nicio notificare necitită")).toBeVisible();
  } else {
    await expect(page.getByText("Nicio notificare necitită")).toBeVisible();
  }
});

test("canalul în timp real (socket.io /admin) se conectează", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Live", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
});

test("notificare în timp real (socket.io) apare ca toast", async ({ page, request }) => {
  test.skip(!MOCK, "necesită hook-ul de emitere al mock-ului");
  await page.goto("/");
  await expect(page.getByText("Live").first()).toBeVisible({ timeout: 20_000 });
  await request.post(`${MOCK_API}/__mock/emit`, {
    data: {
      event: "notification.created",
      payload: { id: crypto.randomUUID(), type: "SECURITY", severity: "WARNING", title: "Test în timp real", body: "x", createdAt: new Date().toISOString(), readAt: null },
    },
  });
  await expect(page.getByRole("status").filter({ hasText: "Test în timp real" })).toBeVisible();
});

test("jurnal de audit afișează înregistrări", async ({ page }) => {
  await page.goto("/audit");
  await expect(page.getByRole("table", { name: "Jurnal de audit" }).or(page.getByText("Nicio înregistrare"))).toBeVisible();
});
