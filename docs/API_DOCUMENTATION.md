# Custos API — v1

The single contract between the backend, the web dashboard and the three device
agents (Android, iOS, Windows). Every component implements exactly what is
written here. The running backend also serves a generated OpenAPI document at
`GET /api/docs` (Swagger UI) and `GET /api/docs-json`.

- Base URL: `https://<your-host>/api/v1`
- Content type: `application/json; charset=utf-8` (except screenshot upload)
- Timestamps: ISO-8601 UTC strings, e.g. `2026-11-29T14:03:00.000Z`
- IDs: UUID v4 strings
- Errors: always

```json
{ "statusCode": 400, "error": "Bad Request", "message": "human readable", "details": [ ... ] }
```

| Status | Meaning |
|---|---|
| 400 | Validation failed (`details` lists fields) |
| 401 | Missing/invalid/expired credentials |
| 403 | Authenticated but not allowed — **also returned when a device sends a data category it has no consent for** (`error: "ConsentRequired"`) |
| 404 | Not found |
| 409 | Conflict (e.g. pairing code already used) |
| 410 | Device revoked — agent must stop collecting, wipe its token and show the "disconnected" screen |
| 429 | Rate limited (`Retry-After` header, seconds) |

---

## 1. Authentication principals

There are two kinds of callers.

### 1.1 Administrator (dashboard)

Single private account (no public registration). Created on the server with
`npm run admin:create` (see INSTALLATION.md).

- Login returns a short-lived **access token** (JWT, 15 min) and a **refresh
  token** (opaque, 30 days, rotated on every use, stored hashed server-side).
- The dashboard receives both as `httpOnly; Secure; SameSite=Strict` cookies
  (`custos_at`, `custos_rt`) **and** a readable `custos_csrf` cookie. Every
  state-changing request from a cookie-authenticated browser must echo that
  value in the `X-CSRF-Token` header (double-submit).
- Non-browser clients (scripts, tests) may instead send
  `Authorization: Bearer <accessToken>`; CSRF does not apply to bearer auth.

### 1.2 Device (agents)

- A device obtains a **device token** (opaque, 48 random bytes, base64url) by
  enrolling with a one-time **pairing code** created by the admin.
- Every device call sends `Authorization: Device <deviceToken>`.
- The server stores only `sha256(deviceToken)`.
- If the admin revokes or deletes the device, every device call returns **410**.

---

## 2. Shared enumerations

```text
Platform        = "ANDROID" | "IOS" | "WINDOWS"
DeviceStatus    = "ACTIVE" | "REVOKED"
ConsentScope    = "DEVICE_INFO"      // model, OS, battery, connectivity (always required)
                | "APP_USAGE"        // foreground app / usage time
                | "APP_INVENTORY"    // installed applications list
                | "LOCATION"         // GPS positions + geofencing
                | "WEB_HISTORY"      // browsing history available through official APIs
                | "SESSIONS"         // logon / logoff / lock / unlock (Windows)
                | "USB"              // USB device connect/disconnect metadata (Windows)
                | "PRINT"            // print job metadata (Windows)
                | "FILES"            // file events in admin-authorised folders (Windows)
                | "NETWORK"          // connection metadata, no payloads (Windows)
                | "SCREENSHOTS"      // visible, announced screenshots (Windows)
                | "PARENTAL_CONTROLS"// app limits / blocking enforced on device
PermissionState = "GRANTED" | "DENIED" | "NOT_REQUESTED" | "RESTRICTED" | "UNAVAILABLE"
ActivityType    = "APP_USAGE" | "APP_INSTALLED" | "APP_REMOVED" | "SESSION"
                | "USB" | "PRINT" | "FILE" | "NETWORK" | "WEB_VISIT"
                | "BATTERY" | "GEOFENCE" | "POLICY_VIOLATION" | "AGENT"
CommandType     = "SYNC_NOW" | "LOCATE_NOW" | "CAPTURE_SCREENSHOT" | "REFRESH_POLICY" | "SHOW_MESSAGE"
CommandStatus   = "PENDING" | "DELIVERED" | "SUCCEEDED" | "FAILED" | "EXPIRED"
NotificationType= "PERMISSION_CHANGED" | "DEVICE_OFFLINE" | "BATTERY_LOW"
                | "GEOFENCE_ENTER" | "GEOFENCE_EXIT" | "POLICY_VIOLATION"
                | "DEVICE_ENROLLED" | "CONSENT_WITHDRAWN" | "AGENT_UPDATE" | "SECURITY"
Severity        = "INFO" | "WARNING" | "CRITICAL"
```

Each ActivityType requires a ConsentScope:

| ActivityType | Required scope |
|---|---|
| APP_USAGE | APP_USAGE |
| APP_INSTALLED, APP_REMOVED | APP_INVENTORY |
| SESSION | SESSIONS |
| USB | USB |
| PRINT | PRINT |
| FILE | FILES |
| NETWORK | NETWORK |
| WEB_VISIT | WEB_HISTORY |
| BATTERY, AGENT | DEVICE_INFO |
| GEOFENCE | LOCATION |
| POLICY_VIOLATION | PARENTAL_CONTROLS |

---

## 3. Device API (called by agents)

### 3.1 `POST /device/enroll` — no auth (pairing code is the credential)

Request:

```json
{
  "pairingCode": "K7Q2-9MZX",
  "platform": "ANDROID",
  "deviceName": "Pixel 8 — Ana",
  "model": "Google Pixel 8",
  "osVersion": "Android 15 (API 35)",
  "agentVersion": "1.0.0",
  "hardwareId": "optional stable per-install id, hashed client-side",
  "consent": {
    "policyVersion": "2026-11-01",
    "acceptedBy": "Ana Popescu",
    "acceptedAt": "2026-11-29T14:00:00.000Z",
    "scopes": ["DEVICE_INFO", "APP_USAGE", "LOCATION"]
  }
}
```

- `pairingCode`: 8 chars `[A-Z2-9]` shown with a dash; server normalises (strips dash/space, uppercases). Single-use, expires 15 min after creation.
- `consent.scopes` must contain `DEVICE_INFO`.
- `consent.policyVersion` must equal the server's current transparency policy version (`GET /device/policy-text`); otherwise 409 with `error: "PolicyVersionMismatch"`.

Response `201`:

```json
{
  "deviceId": "uuid",
  "deviceToken": "base64url…",
  "heartbeatIntervalSec": 300,
  "policy": { /* DevicePolicy, see 3.6 */ }
}
```

Errors: 400 validation, 404 unknown code, 409 used/expired code or policy mismatch, 429.

### 3.2 `GET /device/policy-text` — no auth

Returns the transparency notice the agent must show **before** enrolment and keep
reachable from its main screen.

```json
{ "policyVersion": "2026-11-01", "language": "ro", "title": "…", "body": "markdown…",
  "scopes": [ { "scope": "LOCATION", "title": "Localizare", "description": "…" } ] }
```

Query `?lang=ro|en` (default `ro`).

### 3.3 `POST /device/heartbeat`

```json
{
  "agentVersion": "1.0.0",
  "osVersion": "Android 15 (API 35)",
  "battery": { "level": 0.82, "charging": false },
  "network": "WIFI",
  "permissions": [
    { "name": "PACKAGE_USAGE_STATS", "state": "GRANTED" },
    { "name": "ACCESS_BACKGROUND_LOCATION", "state": "DENIED" }
  ]
}
```

- `battery.level` 0..1, nullable object. `network` ∈ `"WIFI" | "CELLULAR" | "ETHERNET" | "OFFLINE" | "UNKNOWN"`.
- `permissions[].name` is platform-specific free text (≤ 100 chars), max 64 entries. The server upserts DevicePermission rows and raises `PERMISSION_CHANGED` notifications on change.

Response `200`:

```json
{ "serverTime": "…", "pendingCommands": 1, "policyVersion": 7, "heartbeatIntervalSec": 300 }
```

The agent re-fetches `/device/policy` whenever `policyVersion` differs from its cached value, and `/device/commands` when `pendingCommands > 0`.

### 3.4 `POST /device/events` — batch upload, idempotent

```json
{
  "events": [
    {
      "clientEventId": "uuid generated on device",
      "type": "APP_USAGE",
      "occurredAt": "2026-11-29T13:00:00.000Z",
      "endedAt": "2026-11-29T13:25:00.000Z",
      "data": { "packageName": "com.android.chrome", "appName": "Chrome", "durationSec": 1500 }
    }
  ]
}
```

- 1..500 events per request; `data` ≤ 8 KB serialized.
- `(deviceId, clientEventId)` is unique; duplicates are silently accepted (so retries are safe).
- Every event whose type needs a scope not consented → whole request rejected with **403 ConsentRequired** and `details: [{ "type": "USB", "requiredScope": "USB" }]`. Agents must not collect such data in the first place.

`data` shapes (fields not listed are rejected):

| type | data |
|---|---|
| APP_USAGE | `packageName` (bundle id / exe name), `appName`, `durationSec` (int ≥0) |
| APP_INSTALLED / APP_REMOVED | `packageName`, `appName?`, `version?` |
| SESSION | `kind`: `"LOGON" \| "LOGOFF" \| "LOCK" \| "UNLOCK" \| "BOOT" \| "SHUTDOWN"`, `userName?` |
| USB | `kind`: `"CONNECTED" \| "DISCONNECTED"`, `deviceName`, `vendorId?`, `productId?`, `serial?` |
| PRINT | `printerName`, `documentName?`, `pages?`, `userName?` |
| FILE | `kind`: `"CREATED" \| "CHANGED" \| "DELETED" \| "RENAMED"`, `path`, `oldPath?`, `watchedRoot` |
| NETWORK | `processName?`, `protocol`: `"TCP" \| "UDP"`, `remoteAddress`, `remotePort`, `localPort?`, `state?` |
| WEB_VISIT | `url`, `title?`, `browser?` |
| BATTERY | `level` (0..1), `charging` (bool) |
| GEOFENCE | `geofenceId`, `transition`: `"ENTER" \| "EXIT"` |
| POLICY_VIOLATION | `rule`: `"APP_BLOCKED" \| "LIMIT_REACHED" \| "DOWNTIME"`, `packageName?`, `detail?` |
| AGENT | `kind`: `"STARTED" \| "STOPPED" \| "UPDATED" \| "ERROR"`, `message?` |

Response `202`: `{ "accepted": 12, "duplicates": 0 }`.

Server-side derived effects: `BATTERY` with level ≤ 0.15 and not charging → `BATTERY_LOW` notification (max one per device per 6 h); `GEOFENCE` → `GEOFENCE_ENTER/EXIT` notification; `POLICY_VIOLATION` → notification.

Sensitive fields (`url`, `title`, `path`, `oldPath`, `documentName`, `remoteAddress`, `userName`) are encrypted at rest.

### 3.5 `POST /device/locations` — batch, requires `LOCATION` scope

```json
{
  "locations": [
    { "clientEventId": "uuid", "latitude": 44.4268, "longitude": 26.1025,
      "accuracyM": 12.5, "altitudeM": 80.0, "speedMps": 0.0,
      "recordedAt": "2026-11-29T13:05:00.000Z", "source": "GPS" }
  ]
}
```

- 1..500 points; `source` ∈ `"GPS" | "NETWORK" | "FUSED" | "MANUAL"`; lat −90..90, lng −180..180.
- Coordinates are encrypted at rest. The **server** evaluates geofences on ingest
  (enter/exit vs the device's last known state) and raises notifications, so agents
  without native geofencing still get alerts.
- Response `202`: `{ "accepted": 3, "duplicates": 0, "geofenceTransitions": [ { "geofenceId": "uuid", "transition": "ENTER" } ] }`

### 3.6 `GET /device/policy`

```json
{
  "version": 7,
  "heartbeatIntervalSec": 300,
  "locationIntervalSec": 900,
  "consentedScopes": ["DEVICE_INFO", "APP_USAGE", "LOCATION"],
  "geofences": [ { "id": "uuid", "name": "Acasă", "latitude": 44.4, "longitude": 26.1, "radiusM": 150 } ],
  "appLimits": [ { "packageName": "com.zhiliaoapp.musically", "dailyMinutes": 60 } ],
  "blockedApps": [ "com.example.game" ],
  "downtime": { "enabled": true, "start": "22:00", "end": "07:00", "timezone": "Europe/Bucharest" },
  "watchedFolders": [ "C:\\Users\\Ana\\Documents" ],
  "screenshotOnDemand": true
}
```

`watchedFolders` and `screenshotOnDemand` are only meaningful for Windows; other agents ignore them. Fields are always present (empty arrays / `null` downtime).

### 3.7 `GET /device/commands`

Returns pending commands and marks them `DELIVERED`.

```json
{ "commands": [ { "id": "uuid", "type": "LOCATE_NOW", "payload": {}, "createdAt": "…", "expiresAt": "…" } ] }
```

`SHOW_MESSAGE` payload: `{ "title": "…", "body": "…" }`. Other types: `{}`.

### 3.8 `POST /device/commands/{id}/result`

```json
{ "status": "SUCCEEDED", "message": "optional", "data": {} }
```

`status` ∈ `SUCCEEDED | FAILED`. 404 if the command is not this device's.

### 3.9 `POST /device/screenshots` — multipart, requires `SCREENSHOTS` scope

Form fields: `file` (PNG or JPEG, ≤ 8 MB), `capturedAt` (ISO), `commandId?` (uuid).
The agent **must** have shown a visible notice to the logged-in user at capture time.
Stored encrypted (AES-256-GCM) on the server's local disk. Response `201`: `{ "id": "uuid" }`.

### 3.10 `PUT /device/applications` — full inventory replace, requires `APP_INVENTORY`

```json
{ "applications": [ { "packageName": "com.android.chrome", "appName": "Chrome", "version": "131.0", "isSystem": false } ] }
```

Max 2000 items. Response `200`: `{ "count": 87, "added": 2, "removed": 1 }` (added/removed also stored as `APP_INSTALLED`/`APP_REMOVED` activity when consented).

### 3.11 `POST /device/push-token`

```json
{ "provider": "FCM", "token": "…" }
```

`provider` ∈ `"FCM" | "APNS"`. Used only to wake the agent ("you have commands"); push payloads never contain monitored data.

### 3.12 `PUT /device/consent` — change or withdraw consent from the device

```json
{ "policyVersion": "2026-11-01", "acceptedBy": "Ana Popescu", "scopes": ["DEVICE_INFO", "LOCATION"] }
```

Creates a new ConsentRecord, replacing the active one. Removing a scope immediately
blocks that data type. A `CONSENT_WITHDRAWN` notification is raised when scopes are removed.

### 3.13 `DELETE /device` — self-unenroll

The device user can always disconnect. Marks the device `REVOKED`, invalidates the
token, records an audit entry and a notification. Response `204`.

---

## 4. Admin API (called by the dashboard)

All endpoints below require an admin principal (cookie + CSRF, or bearer).

### 4.1 Auth

| Method & path | Body | Response |
|---|---|---|
| `POST /auth/login` | `{ email, password }` | `200 { mfaRequired: false, user }` + cookies, or `200 { mfaRequired: true, mfaToken }` (5-min token, no cookies) |
| `POST /auth/mfa/verify` | `{ mfaToken, code }` | `200 { user }` + cookies |
| `POST /auth/refresh` | — (uses `custos_rt` cookie, or `{ refreshToken }`) | `200 { user }` + rotated cookies |
| `POST /auth/logout` | — | `204`, session revoked, cookies cleared |
| `GET /auth/me` | — | `{ id, email, displayName, role, mfaEnabled, lastLoginAt }` |
| `POST /auth/mfa/setup` | — | `{ secret, otpauthUrl }` (not yet active) |
| `POST /auth/mfa/enable` | `{ code }` | `{ mfaEnabled: true, recoveryCodes: [10 codes] }` |
| `POST /auth/mfa/disable` | `{ password, code }` | `{ mfaEnabled: false }` |
| `POST /auth/password` | `{ currentPassword, newPassword }` | `204`, all other sessions revoked |
| `GET /auth/sessions` | — | list of active sessions `{ id, userAgent, ip, createdAt, lastUsedAt, current }` |
| `DELETE /auth/sessions/{id}` | — | `204` |

For bearer clients, login/verify/refresh responses also include `{ accessToken, refreshToken, expiresIn }` when the request sets header `X-Client: api`.

Password policy: ≥ 12 chars. Login lockout: 5 failures → 15 min per account+IP (and global rate limit).
A TOTP code may be replaced by an unused recovery code.

### 4.2 Pairing & devices

| Method & path | Notes |
|---|---|
| `POST /pairing-codes` `{ label?, platform? }` | → `{ code: "K7Q2-9MZX", expiresAt, enrollUrl }`. `enrollUrl` = `custos://enroll?server=<base>&code=<code>` (QR in dashboard) |
| `GET /devices` | `?status=&platform=` → `[{ id, name, platform, model, osVersion, agentVersion, status, lastSeenAt, online, battery, consentedScopes, createdAt }]` (`online` = seen within 2× heartbeat) |
| `GET /devices/{id}` | Device + `permissions[]` + `activeConsent` + `consentHistory[]` + `pushEnabled` + `stats: { events24h, lastLocation }` |
| `PATCH /devices/{id}` | `{ name?, notes? }` |
| `POST /devices/{id}/revoke` | Token invalidated, status `REVOKED`; data kept |
| `DELETE /devices/{id}` | `?purge=true` (default true) deletes the device and **all** its data (GDPR erasure). Audited |
| `GET /devices/{id}/export` | JSON export of all data held for the device (GDPR access/portability) |

### 4.3 Monitoring

| Method & path | Notes |
|---|---|
| `GET /devices/{id}/activity` | `?type=APP_USAGE&from=&to=&limit=100&cursor=` → `{ items: [Activity], nextCursor }` |
| `GET /devices/{id}/usage` | `?from=&to=` → `{ totalSec, byApp: [{ packageName, appName, totalSec }], byDay: [{ date, totalSec }] }` |
| `GET /devices/{id}/locations` | `?from=&to=&limit=1000` → `[{ id, latitude, longitude, accuracyM, recordedAt, source }]` ascending |
| `GET /devices/{id}/applications` | installed inventory |
| `GET /devices/{id}/screenshots` | metadata list |
| `GET /screenshots/{id}/image` | decrypted image stream (audited) |
| `POST /devices/{id}/commands` | `{ type, payload? }` → Command + `push: "sent"\|"skipped"\|"failed"` (expires in 24 h). `CAPTURE_SCREENSHOT` only for Windows devices with `SCREENSHOTS` consent **and** policy `screenshotOnDemand: true`; `LOCATE_NOW` needs `LOCATION` consent |
| `GET /devices/{id}/commands` | recent commands |

### 4.4 Policies (parental controls)

| Method & path | Notes |
|---|---|
| `GET /devices/{id}/policy` | admin view: `{ version, heartbeatIntervalSec, locationIntervalSec, appLimits, blockedApps, downtime, watchedFolders, screenshotOnDemand, geofenceIds: [uuid], updatedAt }` (geofences by id, not embedded) |
| `PUT /devices/{id}/policy` | `{ heartbeatIntervalSec?, locationIntervalSec?, appLimits?, blockedApps?, downtime?, watchedFolders?, screenshotOnDemand?, geofenceIds? }` → bumps `version`, enqueues `REFRESH_POLICY` |

### 4.5 Geofences

`GET /geofences`, `POST /geofences` `{ name, latitude, longitude, radiusM (25..50000), notifyOnEnter, notifyOnExit, deviceIds: [] }`, `PATCH /geofences/{id}`, `DELETE /geofences/{id}`.

### 4.6 Notifications & dashboard

| Method & path | Notes |
|---|---|
| `GET /notifications` | `?unread=true&limit=50&cursor=` → `{ items: [Notification + device: { id, name, platform } \| null], nextCursor }` |
| `POST /notifications/{id}/read` · `POST /notifications/read-all` | |
| `GET /dashboard/summary` | `{ devices: { total, active, online, revoked }, lastSyncAt, unreadNotifications, recentNotifications: [5], recentActivity: [10], eventsByDay: [{ date, count }] (14 days), byPlatform: { ANDROID, IOS, WINDOWS }, system: { database: "ok", redis: "ok"|"unavailable", uptimeSec, version } }` |
| `GET /reports/usage` | `?deviceId=&from=&to=&format=json\|csv` |
| `GET /audit-logs` | `?action=&limit=&cursor=` |
| `GET /settings` · `PUT /settings` | GET → `{ retentionDays: { activity, locations, screenshots, notifications, auditLogs }, offlineAlertMinutes, timezone, organizationName }`. PUT accepts only `retentionDays`, `offlineAlertMinutes`, `timezone` (days 1–3650; `auditLogs` ≥ 30) |
| `GET /health` (no auth) | `{ status: "ok", database: "ok", redis: "ok"\|"unavailable", version }` |

---

## 5. Real-time channel (dashboard)

Socket.IO at path `/api/socket.io`, namespace `/admin`. Authentication: the
`custos_at` cookie or `auth: { token }`. Server → client events:

| Event | Payload |
|---|---|
| `device.updated` | `{ id, lastSeenAt, online, battery, status }` |
| `notification.created` | Notification |
| `location.created` | `{ deviceId, latitude, longitude, recordedAt }` |
| `activity.created` | `{ deviceId, count }` |

---

## 6. Agent behaviour requirements (all platforms)

1. Show the transparency notice (`/device/policy-text`) and obtain the device user's explicit acceptance per scope **before** enrolment.
2. Stay visible: launcher icon / tray icon, and on Android a persistent foreground-service notification while collecting.
3. Offer "Disconnect" (`DELETE /device`) and "Change consent" (`PUT /device/consent`) from the main screen. Normal uninstall must always work.
4. Never collect data for scopes not consented.
5. Queue data locally when offline (bounded, ≤ 7 days / 50 000 items), upload in batches, retry with exponential backoff + jitter, honour `Retry-After`.
6. On **410**, stop collection, wipe the token and local queue, and show "Device disconnected".
7. Use TLS only. Agents may pin the server certificate's SPKI hash when configured.
