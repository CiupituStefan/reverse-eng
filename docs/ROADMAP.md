# Roadmap

Status legend: ✅ done & tested · 🟡 done, needs validation on real hardware/OS · ⏳ planned

## Delivered (v1.0)

| Area | Status |
|---|---|
| Backend API, database, security, jobs | ✅ 25 unit + 50 e2e tests on PostgreSQL/Redis |
| iOS core logic (CustosKit) | ✅ 88 tests on Linux |
| iOS SwiftUI app + Screen Time extensions | 🟡 written, needs first Xcode build |
| Windows core logic | ✅ 121 tests |
| Windows tray agent + installer | 🟡 compiles/publishes, needs a run on Windows 10/11 |
| Android agent | ✅ 56 unit tests, APK + lint · 🟡 needs a run on a real phone |
| Dashboard | ✅ 41 unit + 31 Playwright tests against the real backend |
| Self-hosting (Docker, Caddy, backups) | 🟡 validated syntactically, needs a Docker host |

## Next steps (in order)

1. **Hardware validation pass** — install the Android APK on a real phone, the Windows agent on a Windows PC, build the iOS app on a Mac; run through `docs/TESTING.md` §Manual acceptance. Fix what breaks.
2. **Deploy to your server** with `infrastructure/docker-compose.yml`; enable 2FA; set up nightly backups and test a restore.
3. **Windows**: send `/device/locations` when Windows location is enabled and consented; optional per-machine service for multi-user PCs; code-signing certificate so SmartScreen does not warn.
4. **Android**: optional Device Owner (DPC) mode for hard app blocking on devices you fully own (factory-reset provisioning); FCM wake-ups.
5. **iOS**: request the FamilyControls distribution entitlement from Apple; enable SPKI pinning once a pin-configuration field is added to the pairing QR.
6. **Key rotation** for `DATA_ENCRYPTION_KEY` (re-encrypt job with key IDs in the `enc:v2:` prefix).
7. **Web Push** for the admin (browser notifications without keeping the dashboard open), self-hosted via VAPID — no third party.
8. **Agent update channel**: signed update manifests served by your own backend.
9. **CI** on your Git host: backend tests with a Postgres service container, dashboard build/tests, `dotnet test`, `swift test`, Gradle unit tests, plus `npm audit`/`trivy` scans.

## Explicitly out of scope (will not be built)

Covert operation (hidden icons, uninstall protection), reading messages/e-mail/chats, call recording or interception, keylogging, remote microphone/camera, password capture, antivirus evasion, subscriptions/licensing/billing.
