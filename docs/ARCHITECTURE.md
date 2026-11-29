# Architecture

**Custos** (Latin for *guardian*) is a private, self-hosted platform for
managing and transparently monitoring your own devices and devices you are
authorised to manage. Project codename: *flexi-monitor*.

## Principles

1. **Private by default.** One administrator account, no public sign-up, no billing, no licensing, no third-party SaaS required. You host it; you own the data.
2. **Transparent by design.** Every agent shows a notice, collects only scopes the device user accepted, stays visible, can be disconnected by its user and uninstalls normally. The server enforces consent: data for a non-consented scope is rejected with `403 ConsentRequired`.
3. **Honest about the OS.** Each platform gets what its public APIs allow and no more (see FEATURE_MATRIX.md).
4. **One contract.** All components talk through the REST API in API_DOCUMENTATION.md.

## Components

```text
                    ┌───────────────────────── your server (Docker) ─────────────────────────┐
  Browser ──HTTPS──▶│ Caddy (TLS, Let's Encrypt)                                             │
  (admin)           │   ├── /            → dashboard  (Next.js 15, React 19, Tailwind)        │
                    │   └── /api/*       → api        (NestJS 11, Prisma 6)                   │
  Android agent ───▶│                         │  ├── PostgreSQL 16  (all data, encrypted fields)│
  iOS app      ───▶ │                         │  ├── Redis 7        (rate limiting)             │
  Windows agent───▶ │                         │  └── /data/storage  (AES-GCM screenshot files)  │
                    └─────────────────────────┼───────────────────────────────────────────────┘
                                              └─(optional wake-up)─▶ FCM / APNs ─▶ agents
```

| Component | Directory | Technology | Why |
|---|---|---|---|
| Backend | `backend/` | Node 22, NestJS 11, Prisma 6, PostgreSQL 16, Redis 7, Socket.IO | Already installed in the audited environment; TypeScript shared mental model with the dashboard; NestJS gives guards/pipes/modules for RBAC and validation; Prisma gives typed queries + versioned migrations |
| Dashboard | `dashboard/` | Next.js 15 App Router, TypeScript, Tailwind, Leaflet + OpenStreetMap, Recharts | Free map stack (no API key); same-origin proxy keeps cookies first-party |
| Android | `android/` | Kotlin, Jetpack Compose, WorkManager, Room | Official, Play-compliant APIs |
| iOS | `ios/` | Swift 6, SwiftUI, FamilyControls, DeviceActivity, ManagedSettings, CoreLocation; `CustosKit` Swift package | Only Apple-sanctioned APIs; core logic testable on Linux |
| Windows | `windows/` | .NET 8, C#, WPF tray app; `Custos.Agent.Core` cross-platform library | Win32/WMI behind interfaces so the logic is tested on Linux |
| Infrastructure | `infrastructure/`, `scripts/` | Docker Compose, Caddy, pg_dump, rclone | Self-hosting with automatic HTTPS and backups, zero recurring cost beyond the server |

**FastAPI vs NestJS.** Both were available. NestJS was chosen because the
dashboard is TypeScript (one language for both web tiers), because Prisma's
migration tooling is mature, and because NestJS guards map directly onto the
two principals (admin, device).

## Backend modules

| Module | Responsibility |
|---|---|
| `common/` | Config validation, AES-256-GCM `CryptoService`, Prisma, Redis, append-only `AuditService`, guards (`AdminGuard`, `DeviceGuard`), consent table, error filter, encrypted `StorageService`, hybrid Redis/memory throttler |
| `auth/` | Login, argon2id, TOTP 2FA + recovery codes, rotating refresh sessions, cookies + CSRF, password change, session management |
| `device-api/` | Everything agents call: enrol, heartbeat, events, locations, policy, commands, screenshots, inventory, push token, consent, self-unenrol; strict per-type event schemas; transparency notice text |
| `devices/` | Admin device management, pairing codes, monitoring queries, commands, GDPR export/erasure |
| `policies/` | Parental-control policy (limits, blocked apps, downtime, intervals, watched folders, geofence assignment), versioned |
| `geofences/` | CRUD + pure server-side geofence evaluation with accuracy hysteresis |
| `notifications/` | Notification store + realtime fan-out |
| `realtime/` | Socket.IO `/admin` namespace, cookie/JWT auth, per-organisation rooms |
| `push/` | FCM HTTP v1 (service-account JWT) and APNs HTTP/2 (ES256) wake-ups; payload contains no monitored data |
| `dashboard/` | Summary, usage reports (JSON/CSV), audit log, settings, health |
| `jobs/` | Daily retention enforcement, 5-minute offline detection |
| `cli/` | `admin:create` (single-admin bootstrap / password reset) |

## Key flows

### Enrolment

1. Admin clicks **Add device** → `POST /pairing-codes` → 8-char single-use code (15 min) + QR `custos://enroll?server=…&code=…`.
2. Agent fetches `GET /device/policy-text`, shows it, the device user ticks scopes and types their name.
3. `POST /device/enroll` with code + consent → server checks code, platform, notice version and that scopes are valid for that platform; creates Device, ConsentRecord and default Policy in one transaction; returns a random device token (only its SHA-256 is stored).

### Data ingest

Agent queues events locally → `POST /device/events` (≤500, idempotent by `clientEventId`) → server checks consent, validates each `data` against a closed schema, encrypts sensitive fields, inserts, derives notifications (low battery, policy violation). Locations go through `POST /device/locations` and are evaluated against assigned geofences on the server.

### Commands

Admin → `POST /devices/{id}/commands` → stored as PENDING (24 h TTL) → optional FCM/APNs wake-up → agent's next heartbeat reports `pendingCommands` → `GET /device/commands` (marks DELIVERED) → `POST /device/commands/{id}/result`.

### Revocation

Admin revoke, admin delete (purge) or the device user's own disconnect → every subsequent agent call returns **410 Gone** → agent wipes its token and queue.

## What was removed from the original brief

Per sections 14–15 of the brief (personal use only), these were **not built**:
subscriptions, licences, billing, payment processor, pricing plans, premium
tiers, public registration, the `Subscriptions` and `Licenses` tables. The
"commercial product with licensing system" wording in section 20 conflicts with
sections 14–15; the later, explicit "eliminate all commercial functionality"
instruction was followed.
