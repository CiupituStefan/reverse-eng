# Custos — Android agent

The native Android agent for Custos, a self-hosted and **transparent** device-management /
parental-control platform. It implements the device API in
[`../docs/API_DOCUMENTATION.md`](../docs/API_DOCUMENTATION.md) (sections 3 and 6).

- Kotlin, Jetpack Compose (Material 3), minSdk 26, target/compileSdk 35, applicationId `app.custos.agent`
- AGP 8.9.3, Kotlin 2.1.21, Gradle 8.14.3 (wrapper), build-tools 35.0.0
- OkHttp + kotlinx.serialization, WorkManager, Room (offline queue), Android Keystore (device token)
- No Google Play services dependency: location uses the platform `LocationManager`

## Ethics and platform rules (built into the code)

| Rule | How the agent follows it |
|---|---|
| No hiding | Normal launcher icon, normal uninstall. No device-admin, no accessibility service, no overlay, nothing that blocks uninstall. |
| Visible while collecting | `MonitoringService` is a foreground service. Its persistent notification reads **"Custos monitorizează: …"** and lists every active scope. It is refreshed whenever consent or policy changes. |
| Consent before enrolment | `GET /device/policy-text` is shown in full, with one checkbox per scope (`DEVICE_INFO` is required by the API). Enrolment sends only the accepted scopes. |
| Consent changeable / disconnect | The main screen has "View notice", "Change consent" (`PUT /device/consent`) and "Disconnect" (`DELETE /device`). If the server cannot be reached, the user can still disconnect locally. |
| Collect only consented scopes | `ConsentGate` (the ActivityType→scope table from the API) is checked **before** collecting and again **before** queueing. Queued items of withdrawn scopes are purged. Effective scopes = local consent ∩ server `consentedScopes`. |
| HTTP 410 | `SyncEngine`/`QueueUploader` → `AgentController.wipe()`: stops the service, cancels WorkManager, clears the Room queue, wipes prefs, deletes the Keystore key, shows "Dispozitiv deconectat". |
| No content | Never reads SMS, calls, notification content, keystrokes, microphone, camera or screen. `CAPTURE_SCREENSHOT` is answered `FAILED` ("not supported on Android"). |
| TLS only | The release network-security-config forbids cleartext. `ServerUrl` accepts `http://` only in debug builds (for `10.0.2.2`/localhost). Optional SPKI pin (`sha256/…`) through OkHttp `CertificatePinner`, set by a setup field or a `&pin=` deep-link parameter. |
| Token safety | The device token is AES-256-GCM encrypted with a non-exportable Android Keystore key. Backups and device transfer are disabled. |

## Build

```bash
cd android
# local.properties (gitignored) must contain: sdk.dir=/opt/android-sdk
./gradlew testDebugUnitTest assembleDebug lint
# APK: app/build/outputs/apk/debug/app-debug.apk
```

> Build-environment note: in the sandbox where this was developed, the Maven Central CDN
> returned random 404s to Gradle. The build was run through a local retrying mirror passed with
> `-I <init-script>` from outside the repository. Nothing in the project depends on that; on a
> normal network, plain `./gradlew …` works.

## Architecture

```
app/src/main/java/app/custos/agent/
├── domain/        pure Kotlin, JVM-unit-tested
│   ├── ConsentGate            ActivityType→ConsentScope table, effective scopes, selection rules
│   ├── PairingCode/ServerUrl/EnrollLinkParser   code normalisation, API base URL, custos://enroll
│   ├── UsageAggregator        UsageEvents → foreground sessions (multi-activity, split screen, screen-off)
│   ├── BackoffPolicy          exponential backoff + full jitter, Retry-After floor
│   ├── QueuePolicy            ≤500 batches, 7-day / 50k eviction
│   ├── GeofenceEvaluator      haversine + enter/exit with hysteresis
│   ├── PolicyViolationDetector  blocked app / daily limit / downtime (midnight-crossing, timezone), once per day
│   ├── BatteryEventPolicy, PermissionStates, DeterministicIds, IsoTime, Enums
├── data/api/      CustosApi (OkHttp), DTOs that match API section 3, ApiResult classification
├── data/local/    Room queue (QueueDatabase, RoomQueueStore), AgentStore (prefs), TokenCipher (Keystore)
├── sync/          QueueUploader, SyncEngine (one cycle), AgentController (enrol/consent/disconnect/wipe),
│                  CommandRouter, EventFactory, PushTokenProvider
├── platform/      Android collectors: DeviceInfo, Permissions, Usage, Inventory, Location, Notifier
├── service/       MonitoringService (visible foreground service + heartbeat ticker)
├── work/          SyncWorker (15-min WorkManager fallback), WorkScheduler, BootReceiver
└── ui/            MainActivity, MainViewModel, Compose screens (Setup, Notice/Consent, Home, Diagnostics, Disconnected)
```

**Sync cycle** (`SyncEngine.runCycle`, behind a mutex): heartbeat (battery, network, permission
states) → re-fetch `/device/policy` if `policyVersion` changed → fetch and run `/device/commands`
if `pendingCommands > 0` → collect what consent allows (BATTERY, APP_USAGE, POLICY_VIOLATION,
inventory, location at `locationIntervalSec`) → flush the queue. Three things trigger a cycle:
the foreground service every `heartbeatIntervalSec` (clamped to 60–3600 s), WorkManager every
15 min (the platform minimum, in case the service was killed), and SYNC_NOW / the "Sincronizează
acum" button.

**Usage sessions**: each completed foreground session becomes one `APP_USAGE` event. Sessions still
open move the query cursor back to their start. Their `clientEventId` is derived from
`(package, start)`, keeping the UUID-v4 bit layout, so re-deriving a session is idempotent
on the server.

**Offline queue**: Room table. Writes evict the oldest items above 50 000, and each cycle drops
items older than 7 days. Uploads go in batches of ≤500. 429/5xx/network errors trigger backoff
with jitter, and backoff is never shorter than `Retry-After`. 403 `ConsentRequired` → re-fetch
policy, purge the rejected types, continue. 410 → wipe. Other 4xx drop the batch, so one poison
item cannot block the queue; the drop is shown in Diagnostics.

**Commands**: SYNC_NOW, LOCATE_NOW (only with LOCATION consent and permission, otherwise `FAILED`
with the reason), REFRESH_POLICY, SHOW_MESSAGE (a normal notification on the "Mesaje de la
administrator" channel). CAPTURE_SCREENSHOT is always `FAILED`.

## Permissions and why each is needed

| Permission | Why |
|---|---|
| `INTERNET`, `ACCESS_NETWORK_STATE` | Talk to the server; report network type (WIFI/CELLULAR/…) in the heartbeat. |
| `POST_NOTIFICATIONS` (runtime, 13+) | Persistent monitoring notification, admin messages, policy-violation notices. If denied, the FGS notification is still visible in the system's running-apps panel. |
| `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_SPECIAL_USE` | The persistent "Custos monitorizează" service. Type `specialUse` is declared with a subtype explaining it is a transparency indicator. `dataSync` was avoided because Android 15 limits it to 6 h/day. |
| `FOREGROUND_SERVICE_LOCATION` | Added to the service type only when LOCATION is consented and the location permission is granted. Lets location keep working while the service runs. |
| `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION` (runtime) | LOCATION scope and LOCATE_NOW. Requested only from the main screen when LOCATION is consented. |
| `ACCESS_BACKGROUND_LOCATION` (runtime, optional) | Lets the location FGS start after reboot or from the background (Android 10+/14+ rules). Without it, location works after the user opens the app. |
| `PACKAGE_USAGE_STATS` (special app-op) | APP_USAGE and parental-control detection. It cannot be requested with a dialog; the app sends the user to *Settings → Usage access*. |
| `RECEIVE_BOOT_COMPLETED` | Restart the visible service and the WorkManager schedule after reboot or update, only when enrolled. |
| `<queries>` MAIN/LAUNCHER and HOME | Package visibility for APP_INVENTORY (launchable apps) and for exempting the launcher from violations. **`QUERY_ALL_PACKAGES` is deliberately not used.** |

Not requested: device admin, accessibility, `SYSTEM_ALERT_WINDOW`, SMS/call-log/contacts,
microphone, camera, notification listener, `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`. The app only
links to the battery-optimisation settings page.

## Real limitations (read this)

- **No emulator or device testing was possible here** (no KVM in the build sandbox). Everything
  Android-framework-bound (UI, service, WorkManager, UsageStats, LocationManager, Keystore, Room)
  compiles and passes lint, but **has not run on a device**.
- **Usage Access is a manual grant.** Android offers no runtime dialog. The main screen guides the
  user. Without it, APP_USAGE and parental-control detection collect nothing, and the heartbeat
  reports `PACKAGE_USAGE_STATS: DENIED/NOT_REQUESTED`.
- **No public app-blocking API.** A normal app cannot block or close other apps. Parental
  controls are therefore **detect + report + notify**: `PolicyViolationDetector` emits
  `POLICY_VIOLATION` (APP_BLOCKED / LIMIT_REACHED / DOWNTIME, once per rule+app+day) and shows a
  visible notification to the device user. Hard enforcement needs Android Enterprise Device Owner /
  Profile Owner (DPC: `DevicePolicyManager.setPackagesSuspended`, `setLockTaskPackages`) or Google
  Family Link. `EnforcementMode.DEVICE_OWNER_SUSPEND_PACKAGES` exists as an extension point but is
  not implemented. The accessibility service is not used to force-close apps, by design.
- Detection runs once per sync cycle (heartbeat interval, ~5 min by default), not in real time.
  Usage events from UsageStats can arrive a little late.
- **Background location (Android 10+)**: "Allow all the time" must be chosen on a separate system
  page (Android 11+). Android 14+ will not start a location FGS from `BOOT_COMPLETED` without
  it; the service then starts without the location type until the app is opened.
- **Doze / OEM battery killers** can delay or stop the ticker and WorkManager. Exempting Custos
  from battery optimisation helps; some OEMs need extra manual settings.
- **WEB_HISTORY is not offered.** Since Android 6 there is no official API for reading browser history.
- **Inventory = launchable apps only** (via `<queries>`), not every package. Install/remove
  activity is derived server-side from the inventory diff (API 3.10). The agent does not send
  `APP_INSTALLED`/`APP_REMOVED` events itself.
- **Geofencing is evaluated by the server** on location ingest (API 3.5). `GeofenceEvaluator` is
  implemented and unit-tested but **not wired** into uploads: GEOFENCE events from the device would
  duplicate the server's notifications. Android `GeofencingClient` is not used, to avoid the Play
  services dependency.
- **PARENTAL_CONTROLS without APP_USAGE**: detection uses usage data locally, but only
  `POLICY_VIOLATION` events are uploaded, never `APP_USAGE`.
- **Push (FCM) is not included.** `PushTokenProvider` has a no-op default. FCM needs the Firebase
  SDK plus a project-specific `google-services.json`, which each self-hosted deployment must
  provide. Commands are fetched on every heartbeat, so push is only a latency optimisation.
- **Google Play policy**: sideloading or a private distribution is the expected channel. Play
  would require a background-location declaration and video, a `specialUse` FGS justification,
  and an Usage-Access/stalkerware-policy review (Play allows transparent parental-control apps with
  a persistent notification and a clear in-app disclosure, which this app provides). Not
  using `QUERY_ALL_PACKAGES` avoids one more restricted-permission declaration.
- The heartbeat interval cannot go below 60 s here (clamped). WorkManager's own minimum is 15 min.

## Lint

`./gradlew lint` reports **"No issues found"**. Relaxations, all explained:
- `build.gradle.kts` disables `GradleDependency`, `NewerVersionAvailable`,
  `AndroidGradlePluginVersion`, `OldTargetApi`. These only say "a newer version exists".
  Versions are pinned to stay compatible with the installed compileSdk 35 / build-tools 35.
- `app/lint.xml`: `Typos` is ignored for the Romanian `values/strings.xml`, because the English
  dictionary flags "alege" (= "choose"). `ObsoleteSdkInt` is ignored for `mipmap-anydpi-v26`,
  because AAPT2 does not resolve the adaptive icon without the `-v26` qualifier.
- Inline suppressions: `HardwareIds` (ANDROID_ID, app-scoped, sent only salted+hashed as the
  optional `hardwareId`); `ImplicitSamInstance` on `stopService(Intent)` (false positive);
  `ProtectedPermissions` on `PACKAGE_USAGE_STATS` (it is an app-op the user grants in Settings);
  `TypographyDashes` on the pairing-code example label.

## Status

Legend: **Tested** = implemented and covered by JVM unit tests that pass. **Untested on device** =
implemented, compiles, passes lint, never run on Android here. **Not implemented**.

| Feature | Status |
|---|---|
| Pairing-code normalisation, server URL normalisation, `custos://enroll` parsing | Tested |
| Enrol request/response shape, auth header, error mapping (404/409/PolicyVersionMismatch/400) | Tested (MockWebServer) |
| Heartbeat / policy / commands / command result / consent / applications / delete / policy-text paths and bodies | Tested (MockWebServer) |
| 403 ConsentRequired parsing + uploader purge-and-continue | Tested |
| 410 → Gone classification (API + uploader) | Tested; the device-side wipe (`AgentController.wipe`) is untested on device |
| 429/503 Retry-After, exponential backoff + jitter, backoff gating, 5xx/network deferral | Tested |
| Batching ≤500, 7-day / 50k bounds (policy + in-memory store), poison-batch drop | Tested; Room implementation untested on device |
| Consent gating table, effective scopes, scope selection rules | Tested |
| Usage-event → session aggregation (merge, split-screen, screen-off, window clipping, cursor) | Tested |
| Policy-violation detection (blocked/limit/downtime, midnight-crossing, dedup per day) | Tested |
| Geofence distance + transitions with hysteresis | Tested (helper not wired into uploads, see limitations) |
| Battery event throttling, permission-state mapping, deterministic UUID v4 ids, event `data` field sets, command routing | Tested |
| Compose UI: setup, transparency notice + per-scope consent, home, change consent, disconnect, diagnostics, disconnected | Untested on device |
| Foreground service with "Custos monitorizează: …" notification, heartbeat ticker | Untested on device |
| WorkManager periodic + expedited sync, boot receiver | Untested on device |
| UsageStatsManager / PackageManager / LocationManager collectors, permission inspector | Untested on device |
| Keystore-encrypted token storage | Untested on device |
| SHOW_MESSAGE notification, violation notifications | Untested on device |
| Romanian default strings + English (`values-en`) | Done (lint `MissingTranslation` clean) |
| FCM push | Not implemented (no-op provider) |
| Hard app blocking (DPC / Device Owner mode) | Not implemented (Android limitation, see above) |
| Instrumented / UI tests (Espresso, Compose test) | Not implemented (no emulator available) |
| WEB_HISTORY, screenshots, Windows-only scopes | Not applicable on Android |
