# Testing

All results below were produced by actually running the suites on
**2026-11-29** in the build container (Ubuntu 24.04, Node 22, PostgreSQL 16,
Redis 7, JDK 21, .NET 8, Swift 6.1). Each suite was re-run by the lead after
the component author reported, from a clean state.

## Summary

| Component | Suite | Command | Result |
|---|---|---|---|
| Backend | Unit (crypto, consent, schemas, geofencing, usage, throttler, push JWTs, config) | `cd backend && npm run test:unit` | ✅ **25 / 25** |
| Backend | E2E against real PostgreSQL + Redis | `cd backend && npm run test:e2e` | ✅ **50 / 50** |
| Dashboard | Lint (`--max-warnings=0`), `tsc --noEmit` | `npm run lint && npx tsc --noEmit` | ✅ 0 issues |
| Dashboard | Unit/component (Vitest + Testing Library + MSW) | `npm test` | ✅ **41 / 41** |
| Dashboard | Production build | `npm run build` | ✅ |
| Dashboard | Playwright E2E **against the real backend** (seeded via the device API, incl. live enrolment over Socket.IO) | see below | ✅ **31 passed**, 2 skipped (mock-only) |
| Android | JVM unit tests (MockWebServer API client, queue/backoff, consent, usage, policy, geofence) | `./gradlew testDebugUnitTest` | ✅ **56 / 56** |
| Android | `assembleDebug` + Android Lint | `./gradlew assembleDebug lint` | ✅ APK built, lint clean |
| Windows | Core xUnit (API client, queue, uploader, consent, aggregator, file filter, TCP/USB parsers, commands, runtime) | `dotnet test tests/Custos.Agent.Core.Tests` | ✅ **121 / 121** |
| Windows | Build incl. WPF/WinForms project (`EnableWindowsTargeting`) + `publish -r win-x64` | `dotnet build Custos.sln` | ✅ 0 warnings, 0 errors |
| iOS | CustosKit XCTest on Linux | `cd ios/CustosKit && swift test` | ✅ **88 / 88** |
| Infra | Compose file validation | `docker compose config --quiet` | ✅ |

**Total automated tests passing: 412** (25 + 50 + 41 + 31 + 56 + 121 + 88).

## Coverage by area required in the brief

| Area | Where it is tested |
|---|---|
| Backend / API | backend unit + e2e (every endpoint family) |
| Frontend | dashboard Vitest + Playwright on the real backend |
| Android / iOS / Windows | per-platform unit suites (logic, API client with fake servers) |
| Authentication | e2e: argon2id, lockout, generic errors, cookies + CSRF, refresh rotation & reuse rejection, logout revocation, sessions, TOTP 2FA, recovery codes, read-only role |
| Permissions | e2e: consent gating (403), platform scope rules, permission-change notifications; RBAC |
| Synchronisation | e2e: idempotent batches, duplicates, commands lifecycle, policy versioning; agents: queue/backoff/Retry-After/410 wipe |
| Security | e2e: encryption at rest (DB rows and files), CSRF, unknown-field rejection, SQLi-style query values, upload magic bytes, CSV formula injection, append-only audit trigger; dashboard: CSP nonce, no CSP violations, CSRF header on writes, HTML in device data rendered as text |
| Database | e2e: migrations applied to a clean DB, constraints, cascades, retention job |
| Notifications | e2e: enrolment, permission change, low battery (throttled), geofence enter/exit, policy violation, consent withdrawn, offline (once per outage); dashboard: live notification via Socket.IO |

## Static analysis of our own builds (brief §12)

Performed with the tools found/installed in the audit, **only on artifacts built from this repository**:

| Artifact | Tool | Finding |
|---|---|---|
| `app-debug.apk` | REA `inspect_apk_signature` | v2 signature, single signer (Android debug key — use your own release key for distribution), self-consistent digest |
| `app-debug.apk` | `aapt2 dump permissions` | Only: INTERNET, ACCESS_NETWORK_STATE, POST_NOTIFICATIONS, FOREGROUND_SERVICE(+SPECIAL_USE, LOCATION), RECEIVE_BOOT_COMPLETED, COARSE/FINE/BACKGROUND_LOCATION, PACKAGE_USAGE_STATS, WAKE_LOCK. No SMS, call log, microphone, camera, contacts, accessibility, device admin |
| `app-debug.apk` | JADX 1.5.3 (161 app classes) | No hard-coded servers or secrets; release network config is TLS-only (cleartext only in debug, for localhost/emulator) |
| `Custos.Agent.exe` (win-x64) | objdump / REA PE inspection | Imports limited to standard Win32 DLLs; our P/Invokes are 8 benign calls (foreground window, idle time, process image name, TCP table). No keyboard hooks, `GetAsyncKeyState`, process injection or AV-evasion APIs. `IsDebuggerPresent`/`VirtualAllocExNuma` come from the .NET runtime host |

## Not tested here (needs hardware or another OS)

| Item | Why | How to test |
|---|---|---|
| Android app on a device (UI, foreground service, UsageStats, location, Keystore, Room) | no KVM → no emulator | install APK on a phone, follow *Manual acceptance* |
| Windows Win32/WMI/WinForms code and installer | Linux container | run on Windows 10/11; build installer with Inno Setup 6 |
| iOS SwiftUI app + Screen Time extensions | no Xcode on Linux | `xcodegen` + Xcode 16 on a Mac, real device (Screen Time does not work in the simulator) |
| Docker images, Caddy TLS, backup/restore scripts | no Docker daemon | on your server (INSTALLATION.md) |
| Real FCM/APNs delivery | needs credentials | configure and send a command |
| Dashboard flows not automated: TOTP login, enabling/disabling 2FA, password change, device revoke/delete, revoking another session | backend paths are covered by backend e2e; UI flows only manually | manual |

## Manual acceptance checklist (run once per release on real devices)

1. Create admin, log in, enable 2FA, log out, log in with TOTP and with a recovery code.
2. Add device → enrol Android by QR; verify the transparency screen, per-scope ticks, persistent notification, dashboard shows it online within one heartbeat.
3. Grant Usage access; use two apps for 5 min; check **Utilizare**.
4. Create a geofence around your location; walk out and back; check ENTER/EXIT notifications.
5. Revoke Usage access → *permission changed* alert. Change consent on the phone to remove Location → alert, map stops updating.
6. Windows: install, enrol, plug a USB stick, print a page (with PrintService log enabled), create a file in a watched folder, request a screenshot → toast + red banner on the PC, image in **Capturi**.
7. Send SHOW_MESSAGE to each device. Disconnect from the device → dashboard shows *revoked*, agent shows *disconnected*. Uninstall normally.
8. Delete a device with purge → data gone; run `scripts/backup.sh` and `scripts/restore.sh` on a test server.

## Running the suites

```bash
cd backend && npm ci && npm run test:unit && npm run test:e2e
```

```bash
cd dashboard && npm ci && npm run lint && npx tsc --noEmit && npm test && npm run build
```

Dashboard Playwright against a real backend (use a **test** instance; the suite creates data):

```bash
cd dashboard && E2E_BASE_URL=http://localhost:3000 E2E_ADMIN_EMAIL=admin@test E2E_ADMIN_PASSWORD='…' E2E_ALLOW_ENROLL=1 npx playwright test --trace off
```

```bash
cd android && ./gradlew testDebugUnitTest assembleDebug lint
```

```bash
cd windows && dotnet test tests/Custos.Agent.Core.Tests && dotnet build Custos.sln
```

```bash
cd ios/CustosKit && swift test
```

Note: in this container Maven Central intermittently returned HTTP 404 to Gradle; builds succeeded through a local retrying cache. On a normal network no workaround should be needed.
