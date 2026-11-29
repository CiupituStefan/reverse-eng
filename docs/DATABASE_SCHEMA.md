# Database schema

PostgreSQL 16, managed by Prisma migrations in `backend/prisma/migrations/`.
Source of truth: `backend/prisma/schema.prisma`.

## Entities

| Table | Purpose | Key columns / constraints |
|---|---|---|
| `Organization` | Your household / private organisation (one per install) | `timezone` |
| `User` | The administrator (plus optional read-only VIEWER) | `email` unique, `passwordHash` (argon2id), `mfaSecretEnc` (AES-GCM), lockout counters |
| `RecoveryCode` | 2FA recovery codes | `codeHash` (SHA-256), `usedAt` |
| `Session` | Admin login sessions | `refreshTokenHash` unique (rotated on every refresh), `revokedAt`, `expiresAt` |
| `PairingCode` | One-time enrolment codes | `codeHash` unique, `expiresAt` (15 min), `usedAt`, optional `platform` |
| `Device` | Enrolled device | `tokenHash` unique (SHA-256 of device token), `status` ACTIVE/REVOKED, battery, network, `lastSeenAt`, encrypted push token |
| `DevicePermission` | Last reported OS permission states | unique `(deviceId, name)` |
| `ConsentRecord` | Immutable record of what the device user accepted | `scopes[]`, `policyVersion`, `acceptedBy`, `acceptedAt`, `supersededAt`; CHECK `DEVICE_INFO ∈ scopes` |
| `DeviceActivity` | Event timeline (usage, sessions, USB, print, files, network, battery, geofence, policy violations…) | unique `(deviceId, clientEventId)` for idempotency; `data` JSON with sensitive fields encrypted in place |
| `Application` | Current installed-app inventory | unique `(deviceId, packageName)` |
| `Location` | GPS fixes | `latitudeEnc`/`longitudeEnc` (AES-GCM), unique `(deviceId, clientEventId)` |
| `Geofence` | Zones | CHECK lat/lng range, CHECK radius 25–50 000 m |
| `GeofenceDevice` | Zone ↔ device assignment | PK `(geofenceId, deviceId)` |
| `GeofenceState` | Last inside/outside state for server evaluation | PK `(geofenceId, deviceId)` |
| `DevicePolicy` | Parental-control policy, versioned | `version`, `appLimits` JSON, `blockedApps[]`, `downtime` JSON, `watchedFolders[]`, `screenshotOnDemand`; CHECK interval ranges |
| `DeviceCommand` | Remote command queue | `status`, `expiresAt`, result fields |
| `Screenshot` | Metadata of encrypted screenshot files | `storageKey`, `sha256` (integrity check on read) |
| `Notification` | Admin alerts | `type`, `severity`, `readAt` |
| `Report` | Log of generated reports | `kind`, `format`, range, `rowCount`, `generatedBy` |
| `AuditLog` | Append-only audit trail | trigger `audit_log_append_only` blocks `UPDATE` |
| `Setting` | Retention & alert settings | CHECK ranges (audit ≥ 30 days) |
| `RevokedDeviceToken` | Token hashes of deleted devices → agents still get 410 | PK `tokenHash` |

The brief's `Subscriptions` and `Licenses` tables were intentionally **not
created** (personal-use platform, see ARCHITECTURE.md).

## Relationships

```text
Organization 1─* User 1─* Session
                  User 1─* RecoveryCode
Organization 1─* Device 1─* DevicePermission | ConsentRecord | DeviceActivity | Application
                        1─* Location | DeviceCommand | Screenshot | Notification | Report
                        1─1 DevicePolicy
Organization 1─* Geofence *─* Device (GeofenceDevice) ; GeofenceState per pair
Organization 1─* PairingCode | AuditLog ; 1─1 Setting
```

Deleting a Device cascades to every child table (GDPR erasure); the API also
removes its screenshot files and records its token hash in `RevokedDeviceToken`.

## Indexes

- `DeviceActivity (deviceId, type, occurredAt DESC)`, `(deviceId, occurredAt DESC)`, `(createdAt)` — timeline queries, filters and retention.
- `Location (deviceId, recordedAt)` — history ranges.
- `Notification (readAt, createdAt DESC)`, `(deviceId, type, createdAt)` — unread lists, throttling.
- `Session (userId, revokedAt)`, `(expiresAt)`; `Device (organizationId, status)`, `(lastSeenAt)`; `AuditLog (createdAt DESC)`, `(action, createdAt)`.

## Encryption at rest

Application-layer AES-256-GCM with `DATA_ENCRYPTION_KEY` (32 bytes). Format
`enc:v1:` + base64(iv‖tag‖ciphertext). Encrypted: coordinates, TOTP secret,
push tokens, event fields `url`, `title`, `path`, `oldPath`, `documentName`,
`remoteAddress`, `userName`, and every screenshot file. A database dump alone
does not reveal them. Also enable disk encryption on the host.

## Retention

Daily job (03:00) deletes, per organisation settings: activity and commands
(default 90 days), locations (30), screenshots incl. files (14), notifications
(90), audit logs (365, minimum 30), expired sessions and old pairing codes.

## Migrations

| Migration | Content |
|---|---|
| `20261129142541_init` | All tables, enums, indexes, foreign keys |
| `20261129142600_check_constraints` | CHECK constraints + append-only audit trigger |
| `20261129142649_revoked_device_tokens` | `RevokedDeviceToken` |

Apply with `npm run db:migrate` (production) — the Docker image does this on start.
