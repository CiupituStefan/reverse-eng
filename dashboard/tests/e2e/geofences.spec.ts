import { expect, test } from "@playwright/test";

test("creează o zonă prin clic pe hartă, apoi o șterge", async ({ page }) => {
  const name = `E2E zonă ${Date.now() % 100000}`;
  await page.goto("/geofences");
  await page.getByRole("button", { name: "Zonă nouă" }).click();
  await page.getByLabel("Nume").fill(name);
  // save without a centre → validation message
  await page.getByRole("button", { name: "Salvează" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Faceți clic pe hartă" })).toBeVisible();

  const map = page.getByRole("region", { name: "Hartă zone geografice" });
  await expect(map.locator(".leaflet-container")).toBeVisible();
  await map.click({ position: { x: 200, y: 150 } });
  await expect(page.getByLabel("Latitudine")).not.toHaveValue("");
  await expect(map.locator(".leaflet-attribution-flag, .leaflet-control-attribution")).toContainText("OpenStreetMap");

  await page.getByLabel("Rază în metri").fill("300");
  await expect(page.getByText("Rază: 300 m")).toBeVisible();
  await page.getByRole("button", { name: "Salvează" }).click();
  await expect(page.getByText("Zona a fost creată.")).toBeVisible();
  await expect(page.getByRole("button", { name: new RegExp(name) })).toBeVisible();

  await page.getByRole("button", { name: `Șterge zona ${name}` }).click();
  await page.getByRole("dialog", { name: "Ștergi zona?" }).getByRole("button", { name: /^Șterge „/ }).click();
  await expect(page.getByText("Zona a fost ștearsă.")).toBeVisible();
  await expect(page.getByRole("button", { name: new RegExp(name) })).toHaveCount(0);
});
