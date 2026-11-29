# Custos

**Private, self-hosted, transparent device management for your own devices**
— Android, iOS and Windows, managed from one web dashboard you host yourself.

*Custos* is Latin for "guardian". Project codename: *flexi-monitor*.

![Overview](docs/screenshots/overview.png)

## What it is (and is not)

- ✅ One administrator account (yours), private dashboard, 2FA, no sign-up, no subscriptions, no third-party SaaS.
- ✅ Location history and geofence alerts, app usage time, installed apps, battery/connectivity, permission changes, parental-control rules, remote commands, and on Windows: sessions, USB, print, file events in chosen folders, connection metadata and announced screenshots.
- ✅ Every agent shows what it collects, asks the device user to consent per category, stays visible, can be disconnected by its user and uninstalls normally. The server rejects data the user did not consent to.
- 🚫 No covert features: no message/e-mail/chat reading, call recording or interception, keylogging, hidden icons, uninstall protection, remote microphone or camera. See [docs/FEATURE_MATRIX.md](docs/FEATURE_MATRIX.md) for exactly what each OS allows.

## Components

| Directory | What | Status |
|---|---|---|
| [`backend/`](backend) | NestJS 11 + Prisma 6 + PostgreSQL 16 + Redis 7 API | ✅ 25 unit + 50 e2e tests |
| [`dashboard/`](dashboard) | Next.js 15 admin dashboard (Romanian UI, maps, charts, realtime) | ✅ 41 unit + 31 e2e tests vs real backend |
| [`android/`](android) | Kotlin / Jetpack Compose agent | ✅ 56 unit tests, APK builds · 🟡 not yet run on a phone |
| [`windows/`](windows) | .NET 8 tray agent + Inno Setup installer | ✅ 121 core tests, compiles & publishes · 🟡 not yet run on Windows |
| [`ios/`](ios) | CustosKit (Swift) + SwiftUI app with Screen Time extensions | ✅ 88 core tests · 🟡 app needs a first Xcode build |
| [`infrastructure/`](infrastructure) | Docker Compose: PostgreSQL, Redis, API, dashboard, Caddy (automatic HTTPS) | 🟡 validated, not yet started on a Docker host |
| [`scripts/`](scripts) | environment audit, secret generation, encrypted backup/restore | |

## Quick start (self-hosted)

```bash
cp infrastructure/.env.example infrastructure/.env && scripts/generate-secrets.sh
```

Put the secrets and your domain in `infrastructure/.env`, then:

```bash
docker compose -f infrastructure/docker-compose.yml --env-file infrastructure/.env up -d --build
```

Full steps, admin creation and device enrolment: [docs/INSTALLATION.md](docs/INSTALLATION.md).

## Documentation

| | |
|---|---|
| [ENVIRONMENT_AUDIT](docs/ENVIRONMENT_AUDIT.md) | Tools found/installed, including reverse-engineering tools |
| [FEATURE_MATRIX](docs/FEATURE_MATRIX.md) | Every feature × Android/iOS/Windows × feasibility × API |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Components, flows, technology choices |
| [API_DOCUMENTATION](docs/API_DOCUMENTATION.md) | The contract between all components (+ Swagger at `/api/docs`) |
| [DATABASE_SCHEMA](docs/DATABASE_SCHEMA.md) | Tables, constraints, indexes, encryption, retention |
| [SECURITY](docs/SECURITY.md) | Threat model and controls |
| [INSTALLATION](docs/INSTALLATION.md) · [DEPLOYMENT](docs/DEPLOYMENT.md) | Self-hosting, backups, production checklist, costs |
| [DEVELOPMENT](docs/DEVELOPMENT.md) · [TESTING](docs/TESTING.md) | Local setup, test results, manual acceptance checklist |
| [ROADMAP](docs/ROADMAP.md) | Next steps |

## Legal

Use Custos only on devices you own or are legally authorised to manage, with the
informed consent of the person using the device (or as a parent, proportionately
for a minor). Covert monitoring of another person is a crime in Romania and the EU.
