# Custos — iOS agent

A transparent device-management / parental-control agent for iPhone and iPad (iOS 16+),
implementing the device side of `docs/API_DOCUMENTATION.md` (section 3, rules in section 6)
using **only public Apple frameworks**. There's no jailbreak, no private API, no MDM profile, no hidden mode
and no reading of messages or calls.

```
ios/
├── CustosKit/                 Swift Package with all the platform-neutral logic (builds + tests on Linux)
│   ├── Sources/CustosKit/
│   │   ├── Models/            Codable contract types, ISO-8601 (ms, UTC) coding, JSONValue
│   │   ├── Networking/        HTTPTransport protocol, URLSessionTransport, APIClient, APIError, SPKI pinning (Apple only)
│   │   ├── Storage/           TokenStore protocol, KeychainTokenStore (#if canImport(Security)), JSON file store
│   │   ├── Queue/             OfflineQueue (file-backed, 7 days / 50 000), SharedInbox (extension → app hand-off)
│   │   ├── Upload/            BatchUploader (≤500/batch, exp. backoff + full jitter, Retry-After), BackoffPolicy
│   │   ├── Consent/           ConsentGate (ActivityType → ConsentScope table), ConsentSelection
│   │   ├── Policy/            PolicyCache, IOSPolicyPlan (what can / cannot be applied on iOS)
│   │   ├── Commands/          CommandDispatcher (SYNC_NOW, LOCATE_NOW, REFRESH_POLICY, SHOW_MESSAGE; CAPTURE_SCREENSHOT → FAILED)
│   │   ├── Geo/               haversine, GeofenceEvaluator (hysteresis), RegionPlanner (iOS 20-region limit)
│   │   ├── Enrollment/        PairingCode, ServerURL normalisation, custos://enroll deep link
│   │   ├── Schedule/          DowntimeSchedule (overnight windows, time zones, DeviceActivity intervals)
│   │   └── Agent/             AgentCore actor: enrol, heartbeat, policy, commands, upload, consent, disconnect, 410 wipe
│   └── Tests/CustosKitTests/  88 XCTest tests with a scriptable FakeTransport
└── App/                       SwiftUI app + 3 extensions (needs Xcode on a Mac, NOT compiled here)
    ├── project.yml            XcodeGen spec (4 targets, entitlements, App Group, local package)
    ├── Custos/                App target: CustosApp, AppModel, onboarding, main screen, diagnostics,
    │                          Screen Time (FamilyControls/ManagedSettings/DeviceActivity), location, notifications, BG refresh
    ├── Shared/                Compiled into app + monitor extension (App Group paths, selection store, downtime enforcer)
    └── Extensions/
        ├── ActivityMonitor/      DeviceActivityMonitor: downtime boundaries, daily-limit thresholds → shield + LIMIT_REACHED
        ├── ActivityReport/       DeviceActivityReport: local-only usage view (no network, by Apple's design)
        └── ShieldConfiguration/  Custom shield text: "Restricționat de Custos" (the restriction is never disguised)
```

## 1. Build & test the core on Linux

```bash
export PATH=/opt/swift/usr/bin:$PATH      # Swift 6.1.2
cd ios/CustosKit
swift build
swift test
```

Result in this environment (Swift 6.1.2, x86_64 Linux):

- `swift build`: `Build complete!` (24/24 compile steps, 0 warnings, 0 errors)
- `swift test`: `Executed 88 tests, with 0 failures (0 unexpected)`

| Suite | Tests | Covers |
|---|---|---|
| ModelsTests | 10 | ISO-8601 `…000Z` encoding, policy decode (contract example), explicit `downtime: null`, unknown scope/command tolerance, enroll JSON keys |
| APIClientTests | 9 | enroll (no auth, normalised code), `Authorization: Device`, 401/403/403 ConsentRequired/404/409/409 PolicyVersionMismatch/410/429/5xx mapping, Retry-After (seconds + HTTP-date), refuses plain http |
| AgentCoreTests | 15 | enrol persists token/state/policy, unsupported scopes stripped, consent-gated `record`, server∩local consent, events 403 ConsentRequired drops type and continues, **410 wipes token + queue + policy + inbox** (heartbeat and upload paths), full sync cycle, consent change (PUT + local purge), disconnect online/offline, geofence events, push token |
| UploaderTests | 11 | 500-item batching, Retry-After honoured, long Retry-After deferred (not slept), backoff+jitter sequence, cap, transport retry, 400 poison batch, >8 KB drop, consent purge, 401 propagation |
| OfflineQueueTests | 9 | persistence across instances, dedupe, max items (100 and the real 50 000), 7-day age bound, gate purge, wipe, SharedInbox ordering |
| ConsentTests | 4 | full ActivityType→scope table from the contract, gate partition, selection normalisation, IOSPolicyPlan |
| GeofenceTests | 8 | haversine (1° lat, Bucharest–Cluj), first fix = no transition, enter/exit with hysteresis, inaccurate fix ignored, OS region apply, 20-region planner |
| DeepLinkTests | 5 | `custos://enroll?server=&code=` parsing + every error, server URL normalisation (https only, loopback http allowed), pairing code rules |
| DowntimeTests | 10 | overnight 22:00–07:00 in Europe/Bucharest, same-day windows, disabled/empty, invalid input, next transition, midnight split, device-TZ conversion, DST, 15-min DeviceActivity minimum |
| CommandDispatcherTests | 7 | CAPTURE_SCREENSHOT → FAILED "unsupported on iOS", each command → handler, SHOW_MESSAGE payload validation, expired/unknown types, results posted, 410 propagation |

## 2. Build the app on a Mac (Xcode 15+ / iOS 16+ device)

```bash
brew install xcodegen
cd ios/App
xcodegen generate          # creates Custos.xcodeproj from project.yml
open Custos.xcodeproj
```

1. Set your **Team** (`DEVELOPMENT_TEAM` in `project.yml` or in Xcode). You need a paid Apple Developer Program membership.
2. Change the identifiers if `ro.custos.*` is not available to you. Change them in all of these places: bundle ids in `project.yml`,
   `group.ro.custos.agent` in the 4 entitlements files and `SharedConfig.appGroupID`, and the keychain group.
3. Run on a **physical device**. FamilyControls, DeviceActivity and APNs don't work in the Simulator.
4. Pair the device: in the dashboard, create a pairing code and scan its QR code with the Camera app (it opens
   `custos://enroll?...`), or type the server and code by hand.

> **Status:** the code in `ios/App` was written against the public iOS 16 SDK APIs but has **not been compiled**.
> Linux has no Xcode or Apple frameworks. Expect a round of small compile fixes the first time you build it in Xcode.

## 3. Entitlements & Apple approvals required

| Item | Where | Notes |
|---|---|---|
| Apple Developer Program (paid) | — | Required for FamilyControls, App Groups, Push and on-device distribution. |
| **Family Controls** `com.apple.developer.family-controls` | app + all 3 extensions | Development builds work on any paid team. **App Store / TestFlight distribution needs Apple's approval**: submit the "Family Controls (Distribution)" entitlement request (developer.apple.com → Account → request form) for **each** bundle id (app + 3 extensions). Expect questions about the use case; Custos fits "parental controls / self-management with consent". |
| **App Groups** `group.ro.custos.agent` | app + all 3 extensions | Shared container for queue, policy cache, inbox and selections. Register it in Certificates, Identifiers & Profiles. |
| Keychain sharing `$(AppIdentifierPrefix)ro.custos.shared` | app | Device token storage (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`, not backed up). |
| **Push Notifications** `aps-environment` | app | APNs token is sent with `POST /device/push-token` (`provider: "APNS"`). The server needs an APNs auth key (.p8) to send silent `content-available` wakes. Pushes never contain monitored data. |
| **Background Modes** | app Info.plist | `location`: background location with Always permission. The blue indicator is shown (`showsBackgroundLocationIndicator`). Justify it in App Review as user-consented geofencing. `fetch`: BGAppRefreshTask (`ro.custos.agent.refresh`). `remote-notification`: silent push → sync / commands. |
| Usage descriptions | app Info.plist | `NSLocationWhenInUseUsageDescription` and `NSLocationAlwaysAndWhenInUseUsageDescription`, written in Romanian. FamilyControls uses Apple's own system prompt. |
| URL scheme `custos` | app Info.plist | Deep link from the dashboard QR code. |

App Review notes: the app is visible (normal icon), shows the server's transparency notice before enrolment, asks for consent per scope,
offers "Change consent" and "Disconnect" on the main screen, and uninstalls normally. On a child device managed through Family Sharing,
iOS itself requires the parent to approve removal.

## 4. Feature status (honest)

Legend: ✅ **core tested on Linux**, 📝 **app code written, not compiled (needs Xcode)**, ❌ **not possible on iOS**

| Feature | Status | How / why |
|---|---|---|
| Enrolment with pairing code + per-scope consent (3.1, 3.2) | ✅ core · 📝 UI | `AgentCore.enroll`, `OnboardingView`. Scopes iOS can't honour are removed before sending. |
| QR / deep link `custos://enroll?server=&code=` | ✅ parse · 📝 `onOpenURL` | `EnrollDeepLink` |
| Heartbeat (3.3): battery, network, permissions | ✅ core · 📝 data | `DeviceInfoProvider` (UIDevice battery, NWPathMonitor, CL/FamilyControls/UN/BG-refresh states) |
| Batch events + offline queue + backoff/jitter + Retry-After (3.4, 6.5) | ✅ | `OfflineQueue`, `BatchUploader` |
| 403 ConsentRequired handling, never collect without consent (6.4) | ✅ | `ConsentGate` checks before collection and again before upload. The queue is purged when consent is withdrawn. |
| 410 → stop, wipe token + queue, "disconnected" screen (6.6) | ✅ core · 📝 `DisconnectedView` | also clears Screen Time shields and selections |
| Policy fetch on version change + cache (3.6) | ✅ | `PolicyCache`, shared with the monitor extension through the App Group |
| Commands SYNC_NOW / LOCATE_NOW / REFRESH_POLICY / SHOW_MESSAGE (3.7, 3.8) | ✅ dispatcher · 📝 iOS handlers | `IOSCommandHandler`. SHOW_MESSAGE appears as a local notification and an in-app alert. |
| CAPTURE_SCREENSHOT | ❌ → `FAILED "unsupported on iOS"` ✅ | No public API to capture other apps. |
| Change consent (3.12) / Disconnect (3.13) | ✅ core · 📝 UI | Disconnect wipes local data even when offline. |
| Push token (3.11) / silent push wake | ✅ API · 📝 AppDelegate | |
| Location batches (3.5) | ✅ core · 📝 `LocationService` | significant change + visits + one-shot fixes. iOS can't sample on a fixed `locationIntervalSec` in the background. |
| Geofencing | ✅ logic · 📝 CLCircularRegion | local hysteresis evaluator + OS region monitoring (nearest 20). The server also evaluates on ingest. |
| BATTERY events | ✅ · 📝 | queued at every sync (DEVICE_INFO) |
| Downtime (policy `downtime`) | ✅ schedule math · 📝 enforcement | DeviceActivity schedules (split at midnight, ≥15 min) and a ManagedSettings shield on all categories except a user-chosen allow-list. |
| Blocked apps (policy `blockedApps`) | 📝 with **manual mapping** | The user maps them with FamilyActivityPicker (see 5). |
| Daily app limits (policy `appLimits`) | 📝 with **manual mapping** | DeviceActivityEvent threshold → shield until midnight, plus POLICY_VIOLATION `LIMIT_REACHED` with an admin-label `detail` and **no `packageName`** |
| Local usage view | 📝 DeviceActivityReport extension | visible on the device only |
| APP_USAGE upload (`packageName`, `durationSec`) | ❌ | Screen Time data is privacy-preserving. ApplicationTokens are opaque, and the report extension is sandboxed with no network access. |
| APP_INVENTORY / APP_INSTALLED / APP_REMOVED (3.10) | ❌ | iOS gives no list of installed apps. `canOpenURL` probing is limited to 50 declared schemes and would be covert, so it isn't used. |
| WEB_VISIT | ❌ | Safari history is not accessible. Content filters (NEFilter) are supervised-only and can't report URLs to the app. |
| SESSION / USB / PRINT / FILE / NETWORK / SCREENSHOTS | ❌ | Windows-only concepts. No public APIs on iOS. |
| SPKI pinning (6.7) | ✅ compiles on Apple only (not tested) | `SPKIPinningDelegate` (RSA-2048/4096, EC P-256/384). Not wired into the default transport. |

## 5. The bundle-id ↔ token mapping gap (important)

The server's policy names apps by bundle id (`"com.zhiliaoapp.musically"`). Screen Time APIs only work with
**opaque `ApplicationToken`s** from `FamilyActivityPicker`. No public API turns a bundle id into a token, or a token back into a bundle id.
Because of this:

1. Each `appLimits[]` / `blockedApps[]` entry appears in **Aplicații limitate / blocate** as "Neasociată" (not yet mapped).
2. The device user picks the matching app(s) or categories in Apple's picker. On a child device in Family Sharing, the parent does this.
   The pairing (label → selection) is stored in the App Group on the device and is **never uploaded**.
3. Custos can't check that the user picked the right app. The admin is warned of this in the event `detail` ("asociată pe dispozitiv de utilizator").
4. Reports back to the server carry only the admin's own label, never an identity derived on the device.
5. Entries the user hasn't mapped are not enforced. The main screen shows how many are still waiting.

Recommendation for the dashboard: label iOS devices "limits require on-device app selection".

## 6. FlexiSPY-type features that are impossible on stock iOS through public APIs

Custos doesn't attempt any of these. Each would need a jailbreak, private APIs, MDM supervision abuse, iCloud-backup
credential harvesting, or deceiving the user, and all of those are excluded by design and by App Review.

| Feature | Why it's impossible (stock iOS, public APIs, App Store) |
|---|---|
| Reading SMS / iMessage | The Messages database sits outside every third-party sandbox. There is no read API. (`MFMessageComposeViewController` can only *compose*, and the user has to press Send.) |
| Reading WhatsApp, Messenger, Telegram, Signal, Snapchat, Instagram DMs… | Each app's data is sandboxed and end-to-end encrypted. No inter-app access. |
| Call logs / call history | No API. CallKit only covers the app's *own* VoIP calls and call-blocking extensions. Call-directory extensions can't see history. |
| Call recording / live call interception | The audio session can't capture cellular calls. Apps get no access to the telephony audio route. |
| Ambient recording / remote microphone activation | The microphone needs a usage prompt and shows an orange indicator. Background recording needs an active, visible audio session. Silent remote activation is not possible. |
| Remote camera / covert photos | The camera needs permission, shows a green indicator, and can't run in the background. |
| Keylogging | Third-party keyboards are sandboxed, can't be forced on the user, have no network access without "Full Access", and are never used for secure fields. Reading other apps' input is not possible. |
| Screenshots / screen recording of other apps | No API. ReplayKit broadcast needs an explicit user start each time and shows a red indicator. |
| Browser history / bookmarks (Safari, Chrome) | Not accessible to other apps. Web content filtering needs supervision and gives no URL log to the app. |
| Email reading (Mail app) | Not accessible to other apps. |
| Photos / files of other apps without permission | Photos needs explicit (often limited) user permission. Other apps' files are sandboxed. |
| Per-app usage export, installed-app list | Screen Time tokens are opaque by design. There is no installed-apps API (see sections 4 and 5). |
| Contacts / calendar exfiltration "silently" | Possible only with a visible permission prompt. Not in Custos' scopes. |
| Hiding the app icon / stealth mode / fake system-app disguise | Not possible for App Store apps and a direct App Review violation. Custos is visible by design (rule 6.2). |
| Preventing uninstall | Only Family Sharing can do this (a parent approves app deletion through Screen Time), or a supervised MDM device. It can't be done unilaterally by an app. |
| Continuous GPS tracking without indicator | Background location shows the system indicator and needs "Always" permission, which the user can revoke anytime. iOS also sends periodic "app used your location" reminders. |
| SIM change alerts, IMEI / phone number reading | No public API for IMEI, phone number or SIM serial. `CTCarrier` is deprecated (iOS 16) and returns placeholder values since iOS 16.4. |
| Wi-Fi network logging (SSID history) | `NEHotspotNetwork.fetchCurrent` returns only the *current* network, needs location permission plus a special entitlement or configuration, and keeps no history. |
| Remote wipe / lock of the device | Only Find My (Apple ID) or MDM can do this. Not available to apps. |

## 7. Known gaps / honest limitations

- **App sources aren't compiled.** There's no Xcode on Linux, so `ios/App` is unverified until it's built on a Mac.
  The riskiest spots are the `ShieldSettings.ActivityCategoryPolicy` pattern match in `CustosActivityMonitor`,
  `DeviceActivityFilter` initialiser arguments, and Swift concurrency annotations on delegates.
- **Background execution is opportunistic.** iOS decides when BG refresh runs. The heartbeat interval from the server
  can't be guaranteed. Wake-ups come from silent push, significant-change relaunches, region events and opening the app.
  Expect the dashboard to show iOS devices as "offline" between wakes.
- **A midnight-spanning downtime is split into two schedules.** Very short segments are widened to Apple's 15-minute minimum.
  This only ever makes downtime slightly *longer*, never shorter. The extension recomputes `isActive` at each boundary.
- **APP_BLOCKED / DOWNTIME violations aren't reported.** Detecting a user tapping a shield would need a ShieldAction extension.
  Only LIMIT_REACHED is reported.
- **Some extension constraints are unconfirmed.** The DeviceActivityMonitor extension has a ~6 MB memory limit. It only reads small JSON files and writes one inbox file.
- **SPKI pinning isn't wired up.** The delegate exists, but pinning isn't enabled in `AppModel` because the contract has no pin configuration field yet.
- **The queue rewrites its JSON file on every change.** That's fine for normal volumes. At the full 50k items a write takes noticeable time.
  `testFiftyThousandBoundAtScale` takes about 8 s on Linux.
