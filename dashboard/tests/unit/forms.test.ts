import { describe, expect, it } from "vitest";
import { validateGeofence, EMPTY_GEOFENCE } from "@/lib/geofence";
import { formToUpdate, policyToForm, validatePolicyForm } from "@/lib/policy-form";
import type { DevicePolicy } from "@/lib/types";
import { validatePasswordChange } from "@/app/(app)/settings/password";
import { validateSettings } from "@/app/(app)/settings/general";
import { describeUserAgent } from "@/app/(app)/settings/sessions";
import { canCaptureScreenshot } from "@/app/(app)/devices/[id]/tabs/commands";
import { safeNext } from "@/app/login/login-form";

const policy: DevicePolicy = {
  version: 3,
  heartbeatIntervalSec: 300,
  locationIntervalSec: 900,
  geofences: [{ id: "g1", name: "Acasă", latitude: 44, longitude: 26, radiusM: 150 }],
  appLimits: [{ packageName: "com.a", dailyMinutes: 60 }],
  blockedApps: ["com.b"],
  downtime: { enabled: true, start: "22:00", end: "07:00", timezone: "Europe/Bucharest" },
  watchedFolders: ["C:\\Users\\Ana\\Documents"],
  screenshotOnDemand: true,
};

describe("policy form", () => {
  it("round-trips and only sends Windows fields for Windows", () => {
    const f = policyToForm(policy);
    expect(f.geofenceIds).toEqual(["g1"]);
    expect(validatePolicyForm(f)).toEqual({});
    const android = formToUpdate(f, "ANDROID");
    expect(android.watchedFolders).toBeUndefined();
    expect(android.screenshotOnDemand).toBeUndefined();
    expect(android.downtime).toEqual(policy.downtime);
    expect(formToUpdate(f, "WINDOWS").watchedFolders).toEqual(policy.watchedFolders);
  });
  it("downtime disabled → null", () => {
    const f = { ...policyToForm(policy), downtimeEnabled: false };
    expect(formToUpdate(f, "IOS").downtime).toBeNull();
  });
  it("validates limits, duplicates, times and intervals", () => {
    const f = policyToForm(policy);
    const bad = {
      ...f,
      heartbeatIntervalSec: 10,
      appLimits: [
        { packageName: "com.a", dailyMinutes: 60 },
        { packageName: "com.a", dailyMinutes: 30 },
        { packageName: "", dailyMinutes: 30 },
        { packageName: "com.c", dailyMinutes: 0 },
      ],
      blockedApps: ["x", "x"],
      downtimeStart: "25:00",
    };
    const e = validatePolicyForm(bad);
    expect(e.heartbeatIntervalSec).toBeDefined();
    expect(e["appLimits.1"]).toMatch(/duplicat/);
    expect(e["appLimits.2"]).toMatch(/identificatorul/);
    expect(e["appLimits.3"]).toMatch(/1440/);
    expect(e.blockedApps).toBeDefined();
    expect(e.downtime).toBeDefined();
  });
});

describe("other validators", () => {
  it("geofence", () => {
    expect(validateGeofence({ ...EMPTY_GEOFENCE })).toMatch(/numele/);
    expect(validateGeofence({ ...EMPTY_GEOFENCE, name: "A" })).toMatch(/clic pe hartă/);
    expect(validateGeofence({ ...EMPTY_GEOFENCE, name: "A", latitude: 44, longitude: 26, radiusM: 10 })).toMatch(/Raza/);
    expect(validateGeofence({ ...EMPTY_GEOFENCE, name: "A", latitude: 44, longitude: 26, radiusM: 150 })).toBeNull();
  });
  it("password change (≥12 chars)", () => {
    expect(validatePasswordChange("", "x".repeat(12), "x".repeat(12))).toMatch(/curentă/);
    expect(validatePasswordChange("old-password", "short", "short")).toMatch(/12/);
    expect(validatePasswordChange("old-password", "new-password-1", "new-password-2")).toMatch(/nu coincid/);
    expect(validatePasswordChange("old-password", "new-password-1", "new-password-1")).toBeNull();
  });
  it("settings (audit log retention min 30 like the backend)", () => {
    const s = { retentionDays: { activity: 90, locations: 30, screenshots: 14, notifications: 90, auditLogs: 365 }, offlineAlertMinutes: 60, timezone: "UTC" };
    expect(validateSettings(s)).toBeNull();
    expect(validateSettings({ ...s, retentionDays: { ...s.retentionDays, auditLogs: 10 } })).toMatch(/30/);
    expect(validateSettings({ ...s, offlineAlertMinutes: 1 })).toMatch(/offline/);
  });
  it("screenshot command gating", () => {
    const win = { platform: "WINDOWS" as const, status: "ACTIVE" as const, consentedScopes: ["DEVICE_INFO", "SCREENSHOTS"] as never };
    expect(canCaptureScreenshot(win, true)).toBe(true);
    expect(canCaptureScreenshot(win, false)).toBe(false);
    expect(canCaptureScreenshot({ ...win, platform: "ANDROID" }, true)).toBe(false);
    expect(canCaptureScreenshot({ ...win, consentedScopes: ["DEVICE_INFO"] as never }, true)).toBe(false);
    expect(canCaptureScreenshot({ ...win, status: "REVOKED" }, true)).toBe(false);
  });
  it("safeNext blocks open redirects", () => {
    expect(safeNext("/devices?x=1")).toBe("/devices?x=1");
    expect(safeNext("//evil.com")).toBe("/");
    expect(safeNext("/\\evil.com")).toBe("/");
    expect(safeNext("https://evil.com")).toBe("/");
    expect(safeNext("/login")).toBe("/");
    expect(safeNext(null)).toBe("/");
  });
  it("user agent summary", () => {
    expect(describeUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36")).toBe("Chrome pe Windows");
    expect(describeUserAgent(null)).toBe("Necunoscut");
  });
});
