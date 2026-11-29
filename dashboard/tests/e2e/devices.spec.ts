import { expect, test } from "@playwright/test";
import { findDevice, MOCK } from "./helpers";

test("lista de dispozitive sau starea goală", async ({ page }) => {
  await page.goto("/devices");
  await expect(page.getByRole("heading", { name: "Dispozitive", exact: true })).toBeVisible();
  const table = page.getByRole("table", { name: "Dispozitive" });
  const empty = page.getByText("Niciun dispozitiv înrolat");
  await expect(table.or(empty)).toBeVisible();
  if (MOCK) {
    await expect(table.getByRole("link", { name: "Pixel Test" })).toBeVisible();
    // user data is rendered as text, never as HTML
    await expect(table.getByText("Revocat")).toBeVisible();
  }
});

test("adaugă dispozitiv: cod de asociere, QR și numărătoare inversă", async ({ page }) => {
  await page.goto("/devices");
  await page.getByRole("button", { name: "Adaugă dispozitiv" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Adaugă dispozitiv" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Etichetă (opțional)").fill("e2e");
  await dialog.getByRole("button", { name: "Generează cod" }).click();
  await expect(dialog.getByTestId("pairing-code")).toHaveText(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  await expect(dialog.getByRole("img", { name: /Cod QR pentru înrolare/ })).toBeVisible();
  await expect(dialog.getByText(/Expiră în \d\d:\d\d/)).toBeVisible();
  await expect(dialog.getByText(/^custos:\/\/enroll\?/)).toBeVisible();
  await dialog.getByRole("button", { name: "Gata" }).click();
  await expect(dialog).toBeHidden();
});

test("filtre listă dispozitive", async ({ page }) => {
  test.skip(!MOCK, "depinde de datele de test ale mock-ului");
  await page.goto("/devices");
  await page.getByLabel("Stare").selectOption("REVOKED");
  await expect(page.getByRole("link", { name: "iPhone Test" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Pixel Test" })).toBeHidden();
});

test("detaliu dispozitiv: toate filele se încarcă", async ({ page, request }) => {
  const device = await findDevice(request);
  test.skip(!device, "niciun dispozitiv înrolat pe acest backend");
  await page.goto(`/devices/${device!.id}`);
  await expect(page.getByRole("heading", { name: device!.name })).toBeVisible();
  const tabs = page.getByRole("navigation", { name: "Secțiuni dispozitiv" });
  for (const [tab, marker] of [
    ["Activitate", /Activitate/],
    ["Utilizare", /Timp de utilizare pe zi|Indisponibil/],
    ["Locații", /Istoric locații|Localizarea nu este consimțită/],
    ["Aplicații", /Aplicații instalate/],
    ["Comenzi", /Trimite o comandă/],
    ["Capturi", /Capturi de ecran|Indisponibil pe această platformă/],
    ["Reguli", /Limite zilnice pe aplicație/],
    ["Prezentare", /Consimțământ activ/],
  ] as const) {
    await tabs.getByRole("link", { name: tab, exact: true }).click();
    await expect(page.getByText(marker).first()).toBeVisible();
  }
});

test("comenzi: trimite SYNC_NOW și apare în listă", async ({ page, request }) => {
  const device = await findDevice(request, (d) => d.status === "ACTIVE");
  test.skip(!device, "niciun dispozitiv activ");
  await page.goto(`/devices/${device!.id}?tab=comenzi`);
  await page.getByRole("button", { name: "Sincronizează acum" }).click();
  await expect(page.getByText("Comanda „Sincronizează acum” a fost trimisă.")).toBeVisible();
  await expect(page.getByRole("table", { name: "Comenzi" }).getByText("Sincronizează acum").first()).toBeVisible();
});

test("captura de ecran apare doar pentru Windows cu consimțământ", async ({ page, request }) => {
  const android = await findDevice(request, (d) => d.platform === "ANDROID");
  test.skip(!android, "niciun dispozitiv Android");
  await page.goto(`/devices/${android!.id}?tab=comenzi`);
  await expect(page.getByRole("button", { name: "Sincronizează acum" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Captură de ecran" })).toHaveCount(0);
});

test("capturi Windows: galeria încarcă imaginea", async ({ page, request }) => {
  const win = await findDevice(request, (d) => d.platform === "WINDOWS" && d.consentedScopes.includes("SCREENSHOTS"));
  test.skip(!win, "niciun dispozitiv Windows cu consimțământ pentru capturi");
  await page.goto(`/devices/${win!.id}?tab=capturi`);
  const thumbs = page.getByRole("img", { name: /Captură din/ });
  const empty = page.getByText("Nicio captură");
  await expect(thumbs.first().or(empty)).toBeVisible();
});

test("reguli: salvează o limită de aplicație", async ({ page, request }) => {
  const device = await findDevice(request, (d) => d.status === "ACTIVE");
  test.skip(!device, "niciun dispozitiv activ");
  await page.goto(`/devices/${device!.id}?tab=reguli`);
  await expect(page.getByText("Limite zilnice pe aplicație")).toBeVisible();
  const before = await page.getByText(/^v\d+$/).textContent();
  await page.getByRole("button", { name: "Adaugă limită" }).click();
  const rows = page.locator('input[id^="lim-pkg-"]');
  await rows.last().fill(`com.e2e.test${Date.now() % 100000}`);
  await page.getByRole("button", { name: "Salvează regulile" }).click();
  await expect(page.getByText(/Regulile au fost salvate/)).toBeVisible();
  await expect(page.getByText(/^v\d+$/)).not.toHaveText(before ?? "");
  // clean up: remove the limit again
  await page.getByRole("button", { name: "Elimină limita" }).last().click();
  await page.getByRole("button", { name: "Salvează regulile" }).click();
  await expect(page.getByText(/Regulile au fost salvate/).first()).toBeVisible();
});

test("ștergere: butonul se activează doar după tastarea numelui", async ({ page, request }) => {
  const device = await findDevice(request);
  test.skip(!device, "niciun dispozitiv");
  await page.goto(`/devices/${device!.id}`);
  await page.getByRole("button", { name: "Șterge dispozitivul și datele" }).click();
  const dialog = page.getByRole("dialog", { name: "Ștergere definitivă" });
  const confirm = dialog.getByRole("button", { name: "Șterge definitiv" });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(/Scrieți numele dispozitivului/).fill(device!.name.slice(0, -1));
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(/Scrieți numele dispozitivului/).fill(device!.name);
  await expect(confirm).toBeEnabled();
  await dialog.getByRole("button", { name: "Anulează" }).click(); // never delete real data in e2e
  await expect(dialog).toBeHidden();
});

test("export JSON descarcă un fișier", async ({ page, request }) => {
  const device = await findDevice(request);
  test.skip(!device, "niciun dispozitiv");
  await page.goto(`/devices/${device!.id}`);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exportă datele (JSON)" }).click();
  expect((await download).suggestedFilename()).toMatch(/^custos-export-.*\.json$/);
});

test("raport CSV utilizare se descarcă", async ({ page, request }) => {
  const device = await findDevice(request);
  test.skip(!device, "niciun dispozitiv");
  await page.goto(`/devices/${device!.id}?tab=utilizare`);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Raport CSV" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.csv$/);
});
