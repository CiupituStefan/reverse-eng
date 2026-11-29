import { describe, expect, it } from "vitest";
import {
  activitySummary,
  formatBattery,
  formatBytes,
  formatCountdown,
  formatDuration,
  formatPairingCode,
  formatRelative,
  formatUptime,
  rangeToIso,
} from "@/lib/format";
import { buildCsp, tileOrigins } from "@/lib/csp";
import { label, SCOPE_LABEL } from "@/lib/labels";

describe("formatters", () => {
  it("durations", () => {
    expect(formatDuration(45)).toBe("45 s");
    expect(formatDuration(600)).toBe("10 min");
    expect(formatDuration(3600)).toBe("1 h");
    expect(formatDuration(5100)).toBe("1 h 25 min");
    expect(formatDuration(null)).toBe("—");
  });
  it("relative time in Romanian", () => {
    const now = new Date("2026-11-29T12:00:00Z");
    expect(formatRelative("2026-11-29T11:59:50Z", now)).toBe("chiar acum");
    expect(formatRelative("2026-11-29T11:55:00Z", now)).toBe("acum 5 min");
    expect(formatRelative("2026-11-29T09:00:00Z", now)).toBe("acum 3 h");
    expect(formatRelative("2026-11-28T12:00:00Z", now)).toBe("ieri");
    expect(formatRelative("2026-11-25T12:00:00Z", now)).toBe("acum 4 zile");
    expect(formatRelative(null, now)).toBe("niciodată");
  });
  it("battery, bytes, uptime, countdown", () => {
    expect(formatBattery(0.824)).toBe("82%");
    expect(formatBattery(1.5)).toBe("100%");
    expect(formatBattery(null)).toBe("—");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatUptime(93784)).toBe("1 z 2 h");
    expect(formatUptime(125)).toBe("2 min");
    expect(formatCountdown(14 * 60_000 + 5_500)).toBe("14:06");
    expect(formatCountdown(-1)).toBe("00:00");
  });
  it("pairing code display", () => {
    expect(formatPairingCode("k7q29mzx")).toBe("K7Q2-9MZX");
    expect(formatPairingCode("K7Q2-9MZX")).toBe("K7Q2-9MZX");
  });
  it("date range covers whole local days", () => {
    const r = rangeToIso("2026-11-01", "2026-11-02");
    expect(new Date(r.to).getTime() - new Date(r.from).getTime()).toBeGreaterThan(47 * 3600_000);
  });
  it("activity summaries are plain text", () => {
    expect(activitySummary("APP_USAGE", { appName: "Chrome", packageName: "com.android.chrome", durationSec: 1500 })).toBe("Chrome · 25 min");
    expect(activitySummary("USB", { kind: "CONNECTED", deviceName: "<b>x</b>" })).toBe("CONNECTED · <b>x</b>");
    expect(activitySummary("NETWORK", { protocol: "TCP", remoteAddress: "1.2.3.4", remotePort: 443 })).toBe("TCP 1.2.3.4:443");
    expect(activitySummary("BATTERY", { level: 0.1, charging: true })).toBe("10% · se încarcă");
  });
  it("labels fall back to the raw key", () => {
    expect(label(SCOPE_LABEL, "LOCATION")).toBe("Localizare");
    expect(label(SCOPE_LABEL, "NEW_SCOPE")).toBe("NEW_SCOPE");
    expect(label(SCOPE_LABEL, null)).toBe("—");
  });
});

describe("CSP", () => {
  it("derives tile origins incl. {s} wildcard", () => {
    expect(tileOrigins(undefined)).toEqual(["https://tile.openstreetmap.org"]);
    expect(tileOrigins("https://{s}.tiles.example.org/{z}/{x}/{y}.png")).toEqual(["https://*.tiles.example.org"]);
    expect(tileOrigins("http://10.0.0.5:8080/tiles/{z}/{x}/{y}.png")).toEqual(["http://10.0.0.5:8080"]);
  });
  it("production policy is nonce-based without unsafe-eval", () => {
    const csp = buildCsp({ nonce: "N", dev: false });
    expect(csp).toContain("script-src 'self' 'nonce-N' 'strict-dynamic'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("connect-src 'self'");
  });
  it("adds socket origin to connect-src when configured", () => {
    const csp = buildCsp({ nonce: "N", dev: false, socketUrl: "https://rt.example.org" });
    expect(csp).toContain("connect-src 'self' https://rt.example.org wss://rt.example.org");
  });
});
