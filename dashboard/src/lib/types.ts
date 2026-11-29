// Types mirror docs/API_DOCUMENTATION.md (v1). Fields the contract does not
// spell out are optional so the UI degrades gracefully.

export type Platform = "ANDROID" | "IOS" | "WINDOWS";
export type DeviceStatus = "ACTIVE" | "REVOKED";
export type ConsentScope =
  | "DEVICE_INFO"
  | "APP_USAGE"
  | "APP_INVENTORY"
  | "LOCATION"
  | "WEB_HISTORY"
  | "SESSIONS"
  | "USB"
  | "PRINT"
  | "FILES"
  | "NETWORK"
  | "SCREENSHOTS"
  | "PARENTAL_CONTROLS";
export type PermissionState = "GRANTED" | "DENIED" | "NOT_REQUESTED" | "RESTRICTED" | "UNAVAILABLE";
export type ActivityType =
  | "APP_USAGE"
  | "APP_INSTALLED"
  | "APP_REMOVED"
  | "SESSION"
  | "USB"
  | "PRINT"
  | "FILE"
  | "NETWORK"
  | "WEB_VISIT"
  | "BATTERY"
  | "GEOFENCE"
  | "POLICY_VIOLATION"
  | "AGENT";
export type CommandType = "SYNC_NOW" | "LOCATE_NOW" | "CAPTURE_SCREENSHOT" | "REFRESH_POLICY" | "SHOW_MESSAGE";
export type CommandStatus = "PENDING" | "DELIVERED" | "SUCCEEDED" | "FAILED" | "EXPIRED";
export type NotificationType =
  | "PERMISSION_CHANGED"
  | "DEVICE_OFFLINE"
  | "BATTERY_LOW"
  | "GEOFENCE_ENTER"
  | "GEOFENCE_EXIT"
  | "POLICY_VIOLATION"
  | "DEVICE_ENROLLED"
  | "CONSENT_WITHDRAWN"
  | "AGENT_UPDATE"
  | "SECURITY";
export type Severity = "INFO" | "WARNING" | "CRITICAL";

export interface User {
  id: string;
  email: string;
  displayName?: string | null;
  role?: string;
  mfaEnabled: boolean;
  lastLoginAt?: string | null;
}

export type LoginResponse = { mfaRequired: false; user: User } | { mfaRequired: true; mfaToken: string };

export interface Battery {
  level: number | null;
  charging?: boolean | null;
}

export interface Device {
  id: string;
  name: string;
  platform: Platform;
  model?: string | null;
  osVersion?: string | null;
  agentVersion?: string | null;
  status: DeviceStatus;
  lastSeenAt?: string | null;
  online: boolean;
  battery?: Battery | null;
  network?: string | null;
  consentedScopes: ConsentScope[];
  createdAt: string;
  notes?: string | null;
}

export interface DevicePermission {
  name: string;
  state: PermissionState;
  updatedAt?: string;
}

export interface ConsentRecord {
  id?: string;
  policyVersion: string;
  acceptedBy: string;
  acceptedAt: string;
  scopes: ConsentScope[];
  createdAt?: string;
}

export interface LocationPoint {
  id?: string;
  latitude: number;
  longitude: number;
  accuracyM?: number | null;
  recordedAt: string;
  source?: string;
}

export interface DeviceDetail extends Device {
  permissions: DevicePermission[];
  activeConsent: ConsentRecord | null;
  stats?: {
    events24h?: number;
    eventsLast24h?: number;
    lastLocation?: LocationPoint | null;
  };
}

export interface PairingCode {
  code: string;
  expiresAt: string;
  enrollUrl: string;
}

export interface DeviceRef {
  id: string;
  name: string;
  platform?: Platform;
}

export interface Activity {
  id: string;
  deviceId?: string;
  deviceName?: string;
  /** dashboard summary embeds the device */
  device?: DeviceRef | null;
  type: ActivityType;
  occurredAt: string;
  endedAt?: string | null;
  data: Record<string, unknown>;
}

export interface Paged<T> {
  items: T[];
  nextCursor: string | null;
}

export interface UsageReport {
  totalSec: number;
  byApp: { packageName: string; appName?: string | null; totalSec: number }[];
  byDay: { date: string; totalSec: number }[];
}

export interface InstalledApp {
  id?: string;
  packageName: string;
  appName?: string | null;
  version?: string | null;
  isSystem?: boolean;
  firstSeenAt?: string;
  updatedAt?: string;
}

export interface Screenshot {
  id: string;
  capturedAt: string;
  commandId?: string | null;
  sizeBytes?: number;
  mimeType?: string;
  createdAt?: string;
}

export interface Command {
  id: string;
  type: CommandType;
  status: CommandStatus;
  payload?: Record<string, unknown>;
  createdAt: string;
  expiresAt?: string;
  deliveredAt?: string | null;
  completedAt?: string | null;
  resultMessage?: string | null;
  push?: unknown;
  message?: string | null;
}

export interface Downtime {
  enabled: boolean;
  start: string;
  end: string;
  timezone: string;
}

export interface AppLimit {
  packageName: string;
  dailyMinutes: number;
}

export interface Geofence {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusM: number;
  notifyOnEnter?: boolean;
  notifyOnExit?: boolean;
  deviceIds?: string[];
  createdAt?: string;
}

export interface DevicePolicy {
  version: number;
  heartbeatIntervalSec: number;
  locationIntervalSec: number;
  /** Contract shape (device view). The admin endpoint returns `geofenceIds` instead. */
  geofences?: Pick<Geofence, "id" | "name" | "latitude" | "longitude" | "radiusM">[];
  geofenceIds?: string[];
  appLimits: AppLimit[];
  blockedApps: string[];
  downtime: Downtime | null;
  watchedFolders: string[];
  screenshotOnDemand: boolean;
}

export interface PolicyUpdate {
  heartbeatIntervalSec?: number;
  locationIntervalSec?: number;
  appLimits?: AppLimit[];
  blockedApps?: string[];
  downtime?: Downtime | null;
  watchedFolders?: string[];
  screenshotOnDemand?: boolean;
  geofenceIds?: string[];
}

export interface Notification {
  id: string;
  type: NotificationType;
  severity: Severity;
  title?: string;
  body?: string | null;
  message?: string | null;
  deviceId?: string | null;
  deviceName?: string | null;
  device?: DeviceRef | null;
  readAt?: string | null;
  read?: boolean;
  createdAt: string;
}

export interface DashboardSummary {
  devices: { total: number; active: number; online: number; revoked: number };
  lastSyncAt: string | null;
  unreadNotifications: number;
  recentNotifications: Notification[];
  recentActivity: Activity[];
  eventsByDay: { date: string; count: number }[];
  byPlatform: Record<Platform, number>;
  system: { database: string; redis: string; uptimeSec: number; version: string };
}

export interface AuditLog {
  id: string;
  action: string;
  actorType?: string | null;
  actorId?: string | null;
  actorEmail?: string | null;
  actor?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  ip?: string | null;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
}

export interface RetentionDays {
  activity: number;
  locations: number;
  screenshots: number;
  notifications: number;
  auditLogs: number;
}

export interface Settings {
  retentionDays: RetentionDays;
  offlineAlertMinutes: number;
  timezone: string;
  /** read-only, returned by the backend */
  organizationName?: string;
}

export interface Session {
  id: string;
  userAgent?: string | null;
  ip?: string | null;
  createdAt: string;
  lastUsedAt?: string | null;
  current: boolean;
}

export interface MfaSetup {
  secret: string;
  otpauthUrl: string;
}
