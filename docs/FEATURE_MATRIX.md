# Feature matrix

**Source of the feature list.** The brief refers to a FlexiSPY feature list
"provided earlier in the conversation", but no list was actually provided. The
list below is built from FlexiSPY's publicly advertised feature categories
(Android, iOS, Windows/macOS). Please send the list you intended if it differs;
this matrix will be updated.

**Ground rule.** Custos is a *transparent, consent-based* tool for devices you
own or are authorised to manage. Features whose purpose is covert interception
of communications or hidden surveillance are **excluded by design** — they are
illegal in Romania/EU without the monitored person's knowledge (Romanian
Criminal Code art. 302 & 226, GDPR art. 5–7, ePrivacy Directive art. 5) and
violate every app store's rules. They are listed so the boundary is explicit.

## Feasibility legend

| Code | Meaning |
|---|---|
| ✅ OFFICIAL | Available through public, documented APIs |
| 🔐 SPECIAL | Available with special permission/entitlement or a manual user grant |
| ⚠️ CONDITIONAL | Only in certain modes (device owner, Family Sharing child, enterprise) |
| 🚧 LIMITED | OS restricts it heavily; only a partial version is possible |
| ⛔ NO API | Not possible through public APIs |
| 🚫 EXCLUDED | Technically possible in some form but deliberately not built (covert / interception) |

Status column: **Built** = implemented in Custos (see each component README for test status) · **Server** = handled by the backend · **—** = not built.

## 1. Device monitoring

| Feature | Android | iOS | Windows | Feasibility | API | Custos |
|---|---|---|---|---|---|---|
| Model, OS version, agent version | ✅ | ✅ | ✅ | ✅ OFFICIAL | `Build`, `UIDevice`, `Environment.OSVersion` | Built |
| Battery level & charging | ✅ | ✅ | ✅ (laptops) | ✅ OFFICIAL | `BatteryManager`, `UIDevice.batteryLevel`, `SystemInformation.PowerStatus` | Built |
| Network type | ✅ | ✅ | ✅ | ✅ OFFICIAL | `ConnectivityManager`, `NWPathMonitor`, `NetworkInterface` | Built |
| Permission status reporting | ✅ | ✅ | ✅ | ✅ OFFICIAL | `checkSelfPermission`, `AuthorizationCenter`, n/a | Built |
| Online/offline detection | ✅ | ✅ | ✅ | ✅ OFFICIAL | heartbeat + server job | Built (server) |
| SIM change alert | 🚧 | ⛔ | — | 🚧 LIMITED (needs `READ_PHONE_STATE`, carrier id restricted since Android 10) | `TelephonyManager` | — |

## 2. Application monitoring

| Feature | Android | iOS | Windows | Feasibility | API | Custos |
|---|---|---|---|---|---|---|
| Foreground app & usage time | 🔐 | 🚧 | ✅ | Android: user grants *Usage access*. iOS: Screen Time data **stays on device** (only threshold events leave it). | `UsageStatsManager`; `DeviceActivity`; `GetForegroundWindow` | Built (Android, Windows); iOS: local report + threshold alerts |
| Installed apps list | 🔐 | ⛔ | ✅ | Android 11+: `QUERY_ALL_PACKAGES` (Play policy) or launcher `<queries>` | `PackageManager`; registry Uninstall keys | Built (Android, Windows) |
| Install / uninstall events | ✅ | ⛔ | ✅ | ✅ OFFICIAL | inventory diff | Built (server diff) |
| App content (screens, text) | ⛔ | ⛔ | ⛔ | Would need accessibility abuse | — | 🚫 EXCLUDED |

## 3. GPS location & 4. Geofencing

| Feature | Android | iOS | Windows | Feasibility | API | Custos |
|---|---|---|---|---|---|---|
| Current / periodic location | 🔐 | 🔐 | 🚧 | Runtime permission; background needs "Allow all the time"/"Always" | `LocationManager`/Fused; `CLLocationManager`; `Windows.Devices.Geolocation` | Built (Android, iOS) |
| Location on demand | ✅ | 🚧 | — | iOS cannot wake an app on demand without push + background modes | command `LOCATE_NOW` | Built |
| Location history + map | ✅ | ✅ | — | server-side | Leaflet + OSM | Built (server + dashboard) |
| Geofence enter/exit alerts | ✅ | ✅ | — | Evaluated **on the server** from uploaded fixes (works for every platform); native `GeofencingClient`/`CLCircularRegion` optional | Haversine with accuracy hysteresis | Built (server) |
| Battery-aware intervals | ✅ | ✅ | — | configurable per device | policy `locationIntervalSec` | Built |

## 5. Activity history

| Feature | Android | iOS | Windows | Feasibility | API | Custos |
|---|---|---|---|---|---|---|
| Unified event timeline | ✅ | ✅ | ✅ | server | `DeviceActivity` table | Built |
| Logon / logoff / lock / unlock | — | — | ✅ | ✅ OFFICIAL | `SystemEvents.SessionSwitch`, WTS | Built (Windows) |
| Boot / shutdown | 🚧 | ⛔ | ✅ | | `BOOT_COMPLETED`; Event Log | Windows built |

## 6. Browsing

| Feature | Android | iOS | Windows | Feasibility | API | Custos |
|---|---|---|---|---|---|---|
| Browser history | ⛔ | ⛔ | 🚧 | Android removed the browser history provider (API 23). iOS: none. Windows: browsers' own SQLite files (locked, per-browser formats) | — | — (Windows scope reserved; not built) |
| Web filtering | ⚠️ | ✅ | ⚠️ | iOS: `ManagedSettings` web content filter. Android/Windows: DNS filtering or enterprise policy | `ManagedSettingsStore.webContent` | iOS app code written |
| Bookmarks | ⛔ | ⛔ | ⛔ | | — | — |

## 7. Calls & 8. Messages

| Feature | Android | iOS | Windows | Feasibility | API | Custos |
|---|---|---|---|---|---|---|
| Call log (numbers, duration) | 🔐 | ⛔ | — | Android: `READ_CALL_LOG` restricted by Play to default dialer apps | `CallLog` | — (not needed for a parental/device tool) |
| Call recording | 🚫 | ⛔ | — | Android 10+ blocks it; covert recording is illegal | — | 🚫 EXCLUDED |
| Live call interception / listening | 🚫 | ⛔ | — | Interception of communications | — | 🚫 EXCLUDED |
| SMS / MMS reading | 🚫 | ⛔ | — | Play restricts to default SMS app; covert reading is illegal | — | 🚫 EXCLUDED |
| WhatsApp, Messenger, Telegram, Signal, Snapchat, Instagram, Viber… | 🚫 | ⛔ | 🚫 | Only via root/jailbreak or accessibility/notification scraping | — | 🚫 EXCLUDED |
| E-mail reading | 🚫 | ⛔ | 🚫 | | — | 🚫 EXCLUDED |
| Keyword alerts in messages | 🚫 | ⛔ | 🚫 | Requires reading messages | — | 🚫 EXCLUDED |

## 9. Files

| Feature | Android | iOS | Windows | Feasibility | API | Custos |
|---|---|---|---|---|---|---|
| File events in authorised folders | 🚧 | ⛔ | ✅ | Android scoped storage blocks other apps' files | `FileSystemWatcher` | Built (Windows, only `watchedFolders`) |
| USB device connect/disconnect | 🚧 | ⛔ | ✅ | | WMI `Win32_DeviceChangeEvent` / PnP | Built (Windows) |
| Print job metadata | — | — | 🔐 | Needs PrintService/Operational log enabled or WMI | `Win32_PrintJob` | Built (Windows) |
| Photos / videos access | 🔐 | 🔐 | ✅ | Would copy personal media | — | — (not built, out of scope) |
| Copying file contents | 🚫 | ⛔ | 🚫 | | — | 🚫 EXCLUDED |

## 10. Screenshots

| Feature | Android | iOS | Windows | Feasibility | API | Custos |
|---|---|---|---|---|---|---|
| On-demand screenshot with visible notice | 🔐 | ⛔ | ✅ | Android: `MediaProjection` asks the user **every session**; iOS: impossible | `Graphics.CopyFromScreen` | Built (Windows only, toast shown each time, consent + policy flag required) |
| Periodic hidden screenshots | 🚫 | ⛔ | 🚫 | | — | 🚫 EXCLUDED |

## 11. Reports

| Feature | Android | iOS | Windows | Feasibility | API | Custos |
|---|---|---|---|---|---|---|
| Usage per app / per day | ✅ | 🚧 (on device only) | ✅ | | server aggregation | Built |
| CSV export | ✅ | ✅ | ✅ | | `/reports/usage?format=csv` | Built |
| Full data export (GDPR) | ✅ | ✅ | ✅ | | `/devices/{id}/export` | Built |

## 12. Notifications

| Feature | Android | iOS | Windows | Feasibility | API | Custos |
|---|---|---|---|---|---|---|
| Dashboard alerts (real-time) | ✅ | ✅ | ✅ | | Socket.IO | Built |
| Permission revoked / consent withdrawn | ✅ | ✅ | ✅ | | heartbeat diff | Built |
| Offline / low battery / geofence / policy violation | ✅ | ✅ | ✅ | | server rules | Built |
| Wake agent via push | 🔐 FCM | 🔐 APNs | — | FCM free (Google account); APNs needs paid Apple Developer Program | FCM HTTP v1, APNs HTTP/2 | Built (server); agents fall back to heartbeat polling |

## 13. Remote administration

| Feature | Android | iOS | Windows | Feasibility | API | Custos |
|---|---|---|---|---|---|---|
| Sync now / refresh policy / show message | ✅ | 🚧 | ✅ | | command queue | Built |
| Remote lock / wipe | ⚠️ | ⚠️ | ⚠️ | Needs Device Admin/Owner, MDM or Intune — destructive | `DevicePolicyManager`, MDM | — (use Google Find My Device / Apple Find My) |
| Remote camera / microphone | 🚫 | ⛔ | 🚫 | | — | 🚫 EXCLUDED |
| SMS remote commands | 🚫 | ⛔ | — | | — | 🚫 EXCLUDED |

## 14. Parental control

| Feature | Android | iOS | Windows | Feasibility | API | Custos |
|---|---|---|---|---|---|---|
| Daily app limits | 🚧 | ✅ | 🚧 | Android: detection + notice; hard blocking only as Device Owner / Family Link. iOS: `DeviceActivity` + `ManagedSettings` shields. Windows: detection + notice (Microsoft Family Safety for enforcement) | | Built (detect & alert on Android/Windows; iOS app code written, needs Mac) |
| Block apps | ⚠️ | ✅ | ⚠️ | same as above | `ManagedSettingsStore.shield` | same |
| Downtime schedule | 🚧 | ✅ | 🚧 | | | same |

## 15. Device administration

| Feature | Android | iOS | Windows | Feasibility | API | Custos |
|---|---|---|---|---|---|---|
| Pairing by one-time code / QR | ✅ | ✅ | ✅ | | `custos://enroll` | Built |
| Revoke / delete with data purge | ✅ | ✅ | ✅ | | | Built |
| Device user can disconnect | ✅ | ✅ | ✅ | | `DELETE /device` | Built |

## 16. Security & stealth features

| Feature | Android | iOS | Windows | Feasibility | Custos |
|---|---|---|---|---|---|
| Hidden app icon / stealth mode | 🚫 | 🚫 | 🚫 | Possible via launcher tricks | 🚫 EXCLUDED — agents always visible |
| Uninstall protection | ⚠️ | ⚠️ | ⚠️ | Device Admin / MDM | 🚫 EXCLUDED — uninstall always works |
| Keylogger | 🚫 | ⛔ | 🚫 | Accessibility abuse / hooks | 🚫 EXCLUDED |
| Password capture | 🚫 | ⛔ | 🚫 | | 🚫 EXCLUDED |
| Antivirus evasion | 🚫 | — | 🚫 | | 🚫 EXCLUDED |
| Encryption in transit & at rest | ✅ | ✅ | ✅ | TLS + AES-256-GCM | Built |
| Consent records & transparency notice | ✅ | ✅ | ✅ | | Built |

## Summary by platform

- **Windows** is the richest platform for transparent monitoring: usage, sessions, USB, print, file events in chosen folders, connection metadata and announced screenshots all use public APIs.
- **Android** supports usage time (after a manual *Usage access* grant), app inventory, location and geofencing. App *blocking* needs Device Owner mode or Google Family Link; Custos detects and reports instead.
- **iOS** is the most restricted: location works; Screen Time (FamilyControls) can **enforce** limits and shields on the device but **never exports** per-app usage or app identities to a server. Distribution requires Apple's FamilyControls entitlement approval and a paid developer account.
