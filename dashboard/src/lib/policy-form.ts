import type { AppLimit, DevicePolicy, Platform, PolicyUpdate } from "./types";

export interface PolicyForm {
  heartbeatIntervalSec: number;
  locationIntervalSec: number;
  appLimits: AppLimit[];
  blockedApps: string[];
  downtimeEnabled: boolean;
  downtimeStart: string;
  downtimeEnd: string;
  downtimeTimezone: string;
  watchedFolders: string[];
  screenshotOnDemand: boolean;
  geofenceIds: string[];
}

/** Geofence ids assigned in a policy, whichever shape the server used. */
export function policyGeofenceIds(p: Pick<DevicePolicy, "geofences" | "geofenceIds">): string[] {
  return p.geofenceIds ?? (p.geofences ?? []).map((g) => g.id);
}

export function policyToForm(p: DevicePolicy, defaultTz = "Europe/Bucharest"): PolicyForm {
  return {
    heartbeatIntervalSec: p.heartbeatIntervalSec,
    locationIntervalSec: p.locationIntervalSec,
    appLimits: (p.appLimits ?? []).map((l) => ({ ...l })),
    blockedApps: [...(p.blockedApps ?? [])],
    downtimeEnabled: !!p.downtime?.enabled,
    downtimeStart: p.downtime?.start ?? "22:00",
    downtimeEnd: p.downtime?.end ?? "07:00",
    downtimeTimezone: p.downtime?.timezone ?? defaultTz,
    watchedFolders: [...(p.watchedFolders ?? [])],
    screenshotOnDemand: !!p.screenshotOnDemand,
    geofenceIds: policyGeofenceIds(p),
  };
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Returns a map of field → Romanian error message; empty when valid. */
export function validatePolicyForm(f: PolicyForm): Record<string, string> {
  const e: Record<string, string> = {};
  if (!Number.isInteger(f.heartbeatIntervalSec) || f.heartbeatIntervalSec < 60 || f.heartbeatIntervalSec > 86400) {
    e.heartbeatIntervalSec = "Între 60 și 86400 de secunde.";
  }
  if (!Number.isInteger(f.locationIntervalSec) || f.locationIntervalSec < 60 || f.locationIntervalSec > 86400) {
    e.locationIntervalSec = "Între 60 și 86400 de secunde.";
  }
  const seen = new Set<string>();
  f.appLimits.forEach((l, i) => {
    const pkg = l.packageName.trim();
    if (!pkg) e[`appLimits.${i}`] = "Completați identificatorul aplicației.";
    else if (seen.has(pkg)) e[`appLimits.${i}`] = "Aplicație duplicată.";
    else if (!Number.isInteger(l.dailyMinutes) || l.dailyMinutes < 1 || l.dailyMinutes > 1440)
      e[`appLimits.${i}`] = "Limita trebuie să fie între 1 și 1440 de minute.";
    seen.add(pkg);
  });
  if (new Set(f.blockedApps.map((b) => b.trim())).size !== f.blockedApps.length) e.blockedApps = "Există aplicații duplicate.";
  if (f.blockedApps.some((b) => !b.trim())) e.blockedApps = "Eliminați rândurile goale.";
  if (f.downtimeEnabled) {
    if (!TIME_RE.test(f.downtimeStart) || !TIME_RE.test(f.downtimeEnd)) e.downtime = "Ore invalide (HH:MM).";
    else if (f.downtimeStart === f.downtimeEnd) e.downtime = "Ora de început și de sfârșit nu pot fi egale.";
    if (!f.downtimeTimezone.trim()) e.downtime = "Alegeți un fus orar.";
  }
  if (f.watchedFolders.some((w) => !w.trim())) e.watchedFolders = "Eliminați rândurile goale.";
  return e;
}

export function formToUpdate(f: PolicyForm, platform: Platform): PolicyUpdate {
  const u: PolicyUpdate = {
    heartbeatIntervalSec: f.heartbeatIntervalSec,
    locationIntervalSec: f.locationIntervalSec,
    appLimits: f.appLimits.map((l) => ({ packageName: l.packageName.trim(), dailyMinutes: l.dailyMinutes })),
    blockedApps: f.blockedApps.map((b) => b.trim()),
    downtime: f.downtimeEnabled
      ? { enabled: true, start: f.downtimeStart, end: f.downtimeEnd, timezone: f.downtimeTimezone.trim() }
      : null,
    geofenceIds: f.geofenceIds,
  };
  if (platform === "WINDOWS") {
    u.watchedFolders = f.watchedFolders.map((w) => w.trim());
    u.screenshotOnDemand = f.screenshotOnDemand;
  }
  return u;
}
