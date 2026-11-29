const LOCALE = "ro-RO";

function toDate(v: string | number | Date | null | undefined): Date | null {
  if (v === null || v === undefined || v === "") return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatDateTime(v: string | number | Date | null | undefined, timeZone?: string): string {
  const d = toDate(v);
  if (!d) return "—";
  return new Intl.DateTimeFormat(LOCALE, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  }).format(d);
}

export function formatDate(v: string | number | Date | null | undefined, timeZone?: string): string {
  const d = toDate(v);
  if (!d) return "—";
  return new Intl.DateTimeFormat(LOCALE, { day: "2-digit", month: "short", year: "numeric", timeZone }).format(d);
}

/** "2026-11-29" → "29 nov." (day labels in charts; date-only strings are treated as UTC). */
export function formatDayShort(isoDate: string): string {
  const d = toDate(isoDate.length === 10 ? `${isoDate}T00:00:00Z` : isoDate);
  if (!d) return isoDate;
  return new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short", timeZone: "UTC" }).format(d);
}

/** Relative time in Romanian, e.g. "acum 5 min", "acum 2 h", "acum 3 zile". */
export function formatRelative(v: string | number | Date | null | undefined, now: Date = new Date()): string {
  const d = toDate(v);
  if (!d) return "niciodată";
  const diffSec = Math.round((now.getTime() - d.getTime()) / 1000);
  if (diffSec < 0) return "în viitor";
  if (diffSec < 45) return "chiar acum";
  const min = Math.round(diffSec / 60);
  if (min < 60) return `acum ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `acum ${h} h`;
  const days = Math.round(h / 24);
  if (days === 1) return "ieri";
  if (days < 30) return `acum ${days} zile`;
  return formatDate(d);
}

/** Seconds → "1 h 25 min" / "12 min" / "45 s". */
export function formatDuration(totalSec: number | null | undefined): string {
  if (totalSec === null || totalSec === undefined || !Number.isFinite(totalSec)) return "—";
  const s = Math.max(0, Math.round(totalSec));
  if (s < 60) return `${s} s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** Seconds → "3 z 4 h" for uptime. */
export function formatUptime(totalSec: number | null | undefined): string {
  if (totalSec === null || totalSec === undefined || !Number.isFinite(totalSec)) return "—";
  const s = Math.max(0, Math.floor(totalSec));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d} z ${h} h`;
  if (h > 0) return `${h} h ${m} min`;
  return `${m} min`;
}

export function formatBattery(level: number | null | undefined): string {
  if (level === null || level === undefined || !Number.isFinite(level)) return "—";
  return `${Math.round(Math.min(1, Math.max(0, level)) * 100)}%`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toLocaleString(LOCALE, { maximumFractionDigits: 1 })} ${units[i]}`;
}

export function formatNumber(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return n.toLocaleString(LOCALE);
}

/** Milliseconds → "mm:ss" countdown. */
export function formatCountdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** Local date input value (YYYY-MM-DD) for a Date. */
export function toDateInput(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Date input range → ISO bounds covering whole local days. */
export function rangeToIso(from: string, to: string): { from: string; to: string } {
  const f = new Date(`${from}T00:00:00`);
  const t = new Date(`${to}T23:59:59.999`);
  return { from: f.toISOString(), to: t.toISOString() };
}

/** Normalise a user-typed pairing/recovery code for display. */
export function formatPairingCode(code: string): string {
  const c = code.replace(/[^A-Z0-9]/gi, "").toUpperCase();
  return c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : code;
}

/** Simple summary line for an activity's data payload (all values rendered as text). */
export function activitySummary(type: string, data: Record<string, unknown> | null | undefined): string {
  const d = data ?? {};
  const s = (k: string) => (d[k] === undefined || d[k] === null ? "" : String(d[k]));
  switch (type) {
    case "APP_USAGE":
      return `${s("appName") || s("packageName")} · ${formatDuration(Number(d.durationSec))}`;
    case "APP_INSTALLED":
    case "APP_REMOVED":
      return [s("appName") || s("packageName"), s("version")].filter(Boolean).join(" ");
    case "SESSION":
      return [s("kind"), s("userName")].filter(Boolean).join(" · ");
    case "USB":
      return [s("kind"), s("deviceName")].filter(Boolean).join(" · ");
    case "PRINT":
      return [s("printerName"), s("documentName"), d.pages ? `${s("pages")} pag.` : ""].filter(Boolean).join(" · ");
    case "FILE":
      return [s("kind"), s("path")].filter(Boolean).join(" · ");
    case "NETWORK":
      return `${s("processName") ? s("processName") + " → " : ""}${s("protocol")} ${s("remoteAddress")}:${s("remotePort")}`;
    case "WEB_VISIT":
      return s("title") || s("url");
    case "BATTERY":
      return `${formatBattery(Number(d.level))}${d.charging ? " · se încarcă" : ""}`;
    case "GEOFENCE":
      return `${s("transition") === "ENTER" ? "Intrare" : "Ieșire"}${s("geofenceName") ? " · " + s("geofenceName") : ""}`;
    case "POLICY_VIOLATION":
      return [s("rule"), s("packageName"), s("detail")].filter(Boolean).join(" · ");
    case "AGENT":
      return [s("kind"), s("message")].filter(Boolean).join(" · ");
    default:
      return Object.keys(d).length ? JSON.stringify(d) : "";
  }
}
