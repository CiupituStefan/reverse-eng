import { createHmac } from "node:crypto";
import type { APIRequestContext, Page } from "@playwright/test";

export const MOCK = process.env.E2E_MOCK === "1";
export const MOCK_API = "http://localhost:4100";
export const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? (MOCK ? "admin@custos.test" : "");
export const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? (MOCK ? "parola-de-test-123" : "");
export const TOTP_SECRET = process.env.E2E_TOTP_SECRET ?? "";

/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s) from a base32 secret — used only when E2E_TOTP_SECRET is set. */
export function totp(secretB32: string, now = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = secretB32.replace(/=+$/, "").replace(/\s/g, "").toUpperCase();
  let bits = "";
  for (const ch of clean) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 1000 / 30)));
  const h = createHmac("sha1", Buffer.from(bytes)).update(counter).digest();
  const off = h[h.length - 1]! & 0xf;
  const code = ((h.readUInt32BE(off) & 0x7fffffff) % 1_000_000).toString();
  return code.padStart(6, "0");
}

export async function login(page: Page, email = ADMIN_EMAIL, password = ADMIN_PASSWORD) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Parolă").fill(password);
  await page.getByRole("button", { name: "Autentificare" }).click();
  const mfa = page.getByRole("heading", { name: "Verificare în doi pași" });
  const home = page.getByRole("heading", { name: "Prezentare generală" });
  await Promise.race([mfa.waitFor(), home.waitFor()]);
  if (await mfa.isVisible()) {
    if (!TOTP_SECRET) throw new Error("Admin has 2FA enabled: set E2E_TOTP_SECRET to run the e2e suite.");
    await page.getByLabel("Cod de verificare").fill(totp(TOTP_SECRET));
    await page.getByRole("button", { name: "Verifică" }).click();
    await home.waitFor();
  }
}

/** First device matching the predicate, via the API with the page's cookies. */
export async function findDevice(
  request: APIRequestContext,
  pred: (d: { id: string; name: string; platform: string; status: string; consentedScopes: string[] }) => boolean = () => true,
) {
  const res = await request.get("/api/v1/devices");
  if (!res.ok()) return null;
  const list = (await res.json()) as { id: string; name: string; platform: string; status: string; consentedScopes: string[] }[];
  return (Array.isArray(list) ? list : []).find(pred) ?? null;
}

export async function mockReset(request: APIRequestContext) {
  if (MOCK) await request.post(`${MOCK_API}/__mock/reset`);
}
