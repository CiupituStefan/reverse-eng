import type {
  ActivityType,
  CommandStatus,
  CommandType,
  ConsentScope,
  NotificationType,
  PermissionState,
  Platform,
  Severity,
} from "./types";

export const PLATFORM_LABEL: Record<Platform, string> = {
  ANDROID: "Android",
  IOS: "iOS",
  WINDOWS: "Windows",
};

export const SCOPE_LABEL: Record<ConsentScope, string> = {
  DEVICE_INFO: "Informații dispozitiv",
  APP_USAGE: "Utilizare aplicații",
  APP_INVENTORY: "Aplicații instalate",
  LOCATION: "Localizare",
  WEB_HISTORY: "Istoric web",
  SESSIONS: "Sesiuni",
  USB: "USB",
  PRINT: "Imprimare",
  FILES: "Fișiere",
  NETWORK: "Rețea",
  SCREENSHOTS: "Capturi de ecran",
  PARENTAL_CONTROLS: "Control parental",
};

export const ALL_SCOPES = Object.keys(SCOPE_LABEL) as ConsentScope[];

export const PERMISSION_STATE_LABEL: Record<PermissionState, string> = {
  GRANTED: "Acordată",
  DENIED: "Refuzată",
  NOT_REQUESTED: "Necerută",
  RESTRICTED: "Restricționată",
  UNAVAILABLE: "Indisponibilă",
};

export const ACTIVITY_LABEL: Record<ActivityType, string> = {
  APP_USAGE: "Utilizare aplicație",
  APP_INSTALLED: "Aplicație instalată",
  APP_REMOVED: "Aplicație dezinstalată",
  SESSION: "Sesiune",
  USB: "USB",
  PRINT: "Imprimare",
  FILE: "Fișier",
  NETWORK: "Rețea",
  WEB_VISIT: "Vizită web",
  BATTERY: "Baterie",
  GEOFENCE: "Zonă geografică",
  POLICY_VIOLATION: "Încălcare regulă",
  AGENT: "Agent",
};
export const ACTIVITY_TYPES = Object.keys(ACTIVITY_LABEL) as ActivityType[];

export const COMMAND_LABEL: Record<CommandType, string> = {
  SYNC_NOW: "Sincronizează acum",
  LOCATE_NOW: "Localizează acum",
  CAPTURE_SCREENSHOT: "Captură de ecran",
  REFRESH_POLICY: "Reîncarcă regulile",
  SHOW_MESSAGE: "Afișează mesaj",
};

export const COMMAND_STATUS_LABEL: Record<CommandStatus, string> = {
  PENDING: "În așteptare",
  DELIVERED: "Livrată",
  SUCCEEDED: "Reușită",
  FAILED: "Eșuată",
  EXPIRED: "Expirată",
};

export const NOTIFICATION_LABEL: Record<NotificationType, string> = {
  PERMISSION_CHANGED: "Permisiune modificată",
  DEVICE_OFFLINE: "Dispozitiv offline",
  BATTERY_LOW: "Baterie descărcată",
  GEOFENCE_ENTER: "Intrare în zonă",
  GEOFENCE_EXIT: "Ieșire din zonă",
  POLICY_VIOLATION: "Încălcare regulă",
  DEVICE_ENROLLED: "Dispozitiv înrolat",
  CONSENT_WITHDRAWN: "Consimțământ retras",
  AGENT_UPDATE: "Actualizare agent",
  SECURITY: "Securitate",
};

export const SEVERITY_LABEL: Record<Severity, string> = {
  INFO: "Informare",
  WARNING: "Avertisment",
  CRITICAL: "Critic",
};

export function label<K extends string>(map: Record<K, string>, key: string | null | undefined): string {
  if (!key) return "—";
  return (map as Record<string, string>)[key] ?? key;
}
