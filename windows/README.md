# Custos Windows Agent

A transparent, consent-based monitoring agent for Windows 10/11, built against
`docs/API_DOCUMENTATION.md` (device API §3, agent rules §6).

It runs as a normal per-user tray application, and **the tray icon is always visible while it
runs**. It collects only the categories (scopes) that the device user ticked, and that the server
also lists in `policy.consentedScopes`. The user can always see what is collected, change consent,
disconnect, or uninstall normally.

## Layout

```
windows/
  Custos.sln
  Directory.Build.props
  src/Custos.Agent.Core/          net8.0, cross-platform logic (all OS calls behind interfaces)
    Contract/   DTOs + enum constants + EventData builders (exact `data` shapes from §3.4)
    Api/        CustosApiClient (HttpClient + System.Text.Json), typed errors (410/403 ConsentRequired/429), SPKI pinning
    Consent/    ConsentMap (ActivityType -> scope table) + ConsentGate (server ∩ local consent)
    Queue/      OfflineEventQueue (SQLite, bounded to 7 days / 50 000, oldest dropped first)
    Upload/     BatchUploader (≤500/batch, backoff with full jitter, Retry-After, 400 bisection, 403/410 handling)
    Policy/     ParentalPolicyEvaluator (warn-only blocked apps / daily limits / downtime)
    Commands/   CommandDispatcher + ScreenshotCommandHandler
    Usage/      UsageAggregator (foreground samples -> APP_USAGE segments)
    Sessions/   SessionTracker (dedupe, lock state)
    Files/      FileEventFilter (only under policy.watchedFolders, debounce, rate cap)
    Network/    NetworkConnectionDiff + TcpTableParser (GetExtendedTcpTable buffers)
    Usb/        UsbDeviceIdParser (VID/PID/serial from the PnP id)
    Platform/   IForegroundWindowProvider, ISessionEventSource, IUsbEventSource, IPrintEventSource,
                INetworkConnectionProvider, IFileWatcherFactory, IScreenCapture, ISecretStore, INotifier, ...
    Runtime/    AgentRuntime (enrol, heartbeat, policy, commands, upload, 410 wipe), collectors, EventSink
  src/Custos.Agent.Windows/       net8.0-windows WinForms tray app (EnableWindowsTargeting=true, so it compiles on Linux)
    Platform/   Win32/WMI/IP Helper/DPAPI/GDI implementations
    UI/         EnrollForm, TransparencyForm ("Ce se monitorizează"), ConsentForm, DiagnosticsForm, TrayNotifier + capture banner
    Properties/PublishProfiles/win-x64.pubxml
  tests/Custos.Agent.Core.Tests/  xUnit (121 tests)
  installer/Custos.iss            Inno Setup 6 script
```

## Build

You need the .NET 8 SDK.

```bash
dotnet test  tests/Custos.Agent.Core.Tests          # Core tests (runs on Linux, macOS or Windows)
dotnet build Custos.sln                             # also compiles the Windows project on Linux (EnableWindowsTargeting)
dotnet publish src/Custos.Agent.Windows -p:PublishProfile=win-x64
#  -> publish/win-x64/Custos.Agent.exe  (self-contained single file, x64, about 160 MB; no .NET install needed)
```

### Installer (on Windows)

1. Install [Inno Setup 6](https://jrsoftware.org/isinfo.php).
2. Run the `dotnet publish` command above, on Windows or Linux, so that `publish/win-x64/Custos.Agent.exe` exists.
3. Run `"C:\Program Files (x86)\Inno Setup 6\ISCC.exe" installer\Custos.iss`.
   The output is `installer\output\CustosAgentSetup-1.0.0-x64.exe`.
4. Recommended: sign the exe and the installer with your own code-signing certificate (`SignTool=` line in the script).
   An unsigned exe may get a SmartScreen warning. This is expected; we do nothing to bypass it.

**What the installer does:**
- Installs per user by default (`%LOCALAPPDATA%\Programs\Custos Agent`, no admin needed). The user can choose "all users" instead (`Program Files`, needs admin).
- Adds a Start-menu shortcut and an entry in **Settings › Apps / Add-Remove Programs**.
- Optionally adds the value `HKCU` (or `HKLM` for all users) `\Software\Microsoft\Windows\CurrentVersion\Run\Custos Agent = "...\Custos.Agent.exe" --background`. This is listed in **Task Manager › Startup apps**, where the user can disable it.
- Optionally, for admin installs only, enables the `Microsoft-Windows-PrintService/Operational` event log (see PRINT below).

It does not install services, drivers or scheduled tasks, and it adds no AV exclusions.

**What uninstalling does:**
1. Runs `Custos.Agent.exe --quit`, which asks the running instance to exit.
2. Runs `--uninstall-cleanup`, which makes a best-effort `DELETE /device` call so the admin sees the device as self-unenrolled, then deletes `%LOCALAPPDATA%\Custos\Agent`.
3. Removes the files, the shortcut and the Run value.

## Runtime behaviour

- **Process:** `Custos.Agent.exe` runs as the logged-in user (`asInvoker`, no elevation). It is single-instance per session.
- **Data directory:** `%LOCALAPPDATA%\Custos\Agent\`, containing:
  - `state.json` (non-secret enrolment state)
  - `policy.json` (cached policy)
  - `policy-text.json` (cached transparency notice)
  - `queue.db` (offline queue)
  - `agent.log` (statuses and counts only, never collected data)
  - `secrets\deviceToken.bin` (the device token, encrypted with DPAPI CurrentUser plus app entropy)
- **Tray menu:** **Ce se monitorizează**, **Schimbă consimțământul**, **Deconectează**, plus Înrolare…, Sincronizează acum, Diagnostic, and Ieșire. The user is allowed to exit. The admin then sees the device go offline.
- **Enrolment window:**
  - Fetches `GET /device/policy-text` and shows the full notice.
  - Shows one opt-in checkbox per scope. Every box starts unticked except the mandatory `DEVICE_INFO`. LOCATION and WEB_HISTORY are shown disabled ("indisponibil pe Windows").
  - Requires an explicit acceptance checkbox and the accepting person's name.
  - Accepts an optional SPKI pin.
- **Consent gating has two layers:**
  1. `ConsentGate`: the effective scopes are `policy.consentedScopes ∩ scopes chosen locally`. Collectors run only while one of their scopes is effective.
  2. `EventSink` drops any event whose type is not allowed before it reaches disk, and the uploader re-checks before sending.
- **Withdrawing consent locally:**
  - takes effect immediately, even offline: the collector stops and queued events of that type are deleted;
  - `PUT /device/consent` is then sent.
  - Newly added scopes start only after the server policy includes them.
- **HTTP 410 on any call** (heartbeat, events, policy, commands, consent): all collectors stop, the token, queue and policy are wiped, `state.json` is marked `Disconnected`, and a "deconectat" notice is shown. Collection stays off until the user explicitly re-enrols.
- **Upload:**
  - Every 60 s, or immediately on `SYNC_NOW`, in batches of ≤500.
  - **429 / 5xx / network errors:** exponential backoff with full jitter (base 2 s, cap 15 min), honouring `Retry-After` (seconds or HTTP date).
  - **403 ConsentRequired:** the queued events of the listed types are dropped and the policy is re-fetched.
  - **400:** the batch is bisected and only the single invalid event is dropped.
  - **401:** reported in diagnostics; the token is kept.
- **Heartbeat:**
  - Sent every `heartbeatIntervalSec`.
  - Re-fetches the policy when `policyVersion` changes, and fetches and runs commands when `pendingCommands > 0`.
  - `permissions[]` reports each collector's state (GRANTED / NOT_REQUESTED / DENIED / UNAVAILABLE), plus `SCREEN_CAPTURE`, `INSTALLED_APPS` and `PRINT_SERVICE_OPERATIONAL_LOG`.
  - Sends a BATTERY event when the level changes by ≥5% or the charging state changes.
- **Commands:**

  | Command | Behaviour |
  |---|---|
  | `SYNC_NOW` | Heartbeat and upload immediately |
  | `REFRESH_POLICY` | Re-fetch the policy |
  | `SHOW_MESSAGE` | Tray balloon |
  | `CAPTURE_SCREENSHOT` | See below |
  | `LOCATE_NOW` | FAILED ("not supported") |
  | Expired command | FAILED |

  `CAPTURE_SCREENSHOT` runs only if the `SCREENSHOTS` scope is effective **and** `policy.screenshotOnDemand` is true, with at most one capture per 30 s. The steps are:
  1. Show a tray balloon/toast **and** a top-most red on-screen banner ("CAPTURĂ DE ECRAN ÎN CURS"). The banner is there because Focus Assist can suppress toasts.
  2. Wait about 2 s.
  3. Capture. The banner is intentionally visible in the image.
  4. Upload as JPEG (≤8 MB) with `commandId`.
- **TLS only:** an `http://` server URL is rejected. Optional SPKI pins are checked *in addition to* normal chain validation.

## Features, Windows mechanism, privileges

| Scope | Mechanism | Privileges / prerequisites | Notes |
|---|---|---|---|
| DEVICE_INFO | Registry `HKLM\...\Windows NT\CurrentVersion`; WMI `Win32_ComputerSystem`; `SystemInformation.PowerStatus`; `NetworkInterface` | Standard user | The hardware id is the SHA-256 of `MachineGuid`, hashed on the client; the raw id is never sent |
| APP_USAGE | `GetForegroundWindow` → `GetWindowThreadProcessId` → `QueryFullProcessImageName` + file description, sampled every 5 s; `GetLastInputInfo` for idle (>3 min = not counted) | Standard user | `packageName` = lowercase exe name. **Window titles are never read.** UWP apps are resolved through `ApplicationFrameHost` child windows. Lock screen / idle is not counted |
| APP_INVENTORY | Uninstall registry keys (HKLM 64/32-bit, HKCU) → `PUT /device/applications` every 24 h | Standard user | The server derives APP_INSTALLED/APP_REMOVED. `packageName` = the Uninstall subkey name |
| SESSIONS | `SystemEvents.SessionSwitch` / `SessionEnding` (WTS notifications) | Standard user | Only the agent's own user session. LOGON is reported when the agent starts from the Run key |
| USB | WMI `__InstanceCreationEvent`/`__InstanceDeletionEvent` on `Win32_PnPEntity` (`WITHIN 2`) | Standard user (root\cimv2 read) | One event per physical device: interface children (`&MI_`) and root hubs are filtered out. Serial is reported only when it is a real serial (no `&`) |
| PRINT | Preferred: the `Microsoft-Windows-PrintService/Operational` log, event 307 (`EventLogWatcher`). Fallback: WMI `Win32_PrintJob` creation events (`WITHIN 1`) | The 307 log is **disabled by default**. An admin must run `wevtutil sl Microsoft-Windows-PrintService/Operational /e:true` (an installer task does this for admin installs). Reading it works as a standard user. The WMI fallback needs no admin | The WMI fallback can miss very short jobs and often reports 0 pages (then `pages` is omitted). The agent picks the source at startup |
| FILES | `FileSystemWatcher`, one per root in `policy.watchedFolders` | Standard user (needs read access to the folder) | Core re-checks every path; only strict sub-paths of a watched root pass. Whole drives (`C:\`), relative paths and `..` are refused. Renames out of / into a root become DELETED / CREATED and never leak the outside path. Office `~$` and `.tmp` files are ignored. Debounce is 2 s; cap is 300 events/min. **File contents are never opened** |
| NETWORK | `GetExtendedTcpTable(TCP_TABLE_OWNER_PID_ALL)` for IPv4 + IPv6, every 30 s, diffed | Standard user | Metadata only: process, remote IP:port, local port, state. Reports new ESTABLISHED, non-loopback connections, with a 10-minute cooldown per (process, remote, port) and ≤100 per poll. No packet capture, no payloads, no DNS lookups. **UDP is not reported**: the UDP table has no remote endpoint |
| SCREENSHOTS | `Graphics.CopyFromScreen` over the virtual screen (all monitors), JPEG | Standard user, interactive session | Only on command, with a visible notice (see above). PerMonitorV2 DPI-aware so captures are full resolution |
| PARENTAL_CONTROLS | Foreground samples + policy (`blockedApps`, `appLimits`, `downtime` in the policy's IANA timezone) | Standard user | **Warn-only:** shows a balloon and sends POLICY_VIOLATION (APP_BLOCKED once per 10 min per app, LIMIT_REACHED once per day, DOWNTIME once per window). Never kills or hides processes |
| LOCATION, WEB_HISTORY | Not implemented | – | Offered as disabled in the UI. `ValidateScopes` refuses them |

The agent never does any of the following: keylogging (only `GetLastInputInfo`'s timestamp is used), reading message or
document contents, reading window titles, using the microphone or camera, capturing network payloads, loading kernel
drivers, injecting into or hooking other processes, hiding itself, or creating persistence beyond the visible Run value.
The complete list of Win32 calls is in `src/Custos.Agent.Windows/Platform/NativeMethods.cs`.

## Status (honest)

Verified on Linux build host (2026-11-29, .NET SDK 8.0.428):
- `dotnet test tests/Custos.Agent.Core.Tests` → **Passed: 121, Failed: 0, Skipped: 0**
- `dotnet build Custos.sln` → **Build succeeded, 0 warnings, 0 errors** (includes the net8.0-windows project)
- `dotnet publish src/Custos.Agent.Windows -p:PublishProfile=win-x64` → `publish/win-x64/Custos.Agent.exe`, PE32+ GUI x86-64, ~164 MB self-contained single file (native `e_sqlite3.dll` bundled)
- **Nothing has been run on Windows yet.**

| Area | Status |
|---|---|
| API client: all device endpoints §3.1–3.4, 3.6–3.10, 3.12, 3.13 (§3.5 locations and §3.11 push-token are not used on Windows); error mapping; Retry-After; https enforcement; timestamp format | **Implemented + tested** (fake in-process HTTP handler) |
| Enrolment flow: code normalisation/validation, DEVICE_INFO required, hashed hardwareId, token in secret store, state persisted across restart | **Implemented + tested** (Core); enrolment UI **compiles, untested on Windows** |
| Consent gating (map table, server ∩ local, sink drop, uploader re-check, purge on withdrawal/policy) | **Implemented + tested** |
| Offline queue (SQLite, persistence across reopen, 7 days / 50k bounds, dedupe, RemoveTypes, Clear) | **Implemented + tested** |
| Batch uploader (500 batching, backoff + jitter, Retry-After, 403 ConsentRequired, 410, 400 bisection, transport errors) | **Implemented + tested** |
| 410 handling (heartbeat and upload paths: stop collectors, wipe token/queue/policy, disconnected state persists) | **Implemented + tested** |
| Change consent / self-disconnect (incl. offline behaviour) | **Implemented + tested** (Core); forms **compile, untested on Windows** |
| Command dispatch (SCREENSHOT refused without scope / with policy off, notice-before-capture order, rate limit, expiry, unsupported LOCATE_NOW, SHOW_MESSAGE, result POST) | **Implemented + tested** (with fake capture/notifier) |
| Usage aggregator, session tracker, file filter, network diff + TCP table parsing, USB id parsing, parental evaluator | **Implemented + tested** (pure logic, synthetic inputs) |
| SPKI pin validation logic | **Implemented + tested** (self-signed certs); not exercised against a live TLS server |
| Win32 foreground provider, SystemEvents sessions, WMI USB, WMI/EventLog print, IP Helper TCP table P/Invoke, FileSystemWatcher, GDI capture, DPAPI store, device info, registry inventory | **Implemented, compiles, untested on Windows** |
| Tray icon/menu, capture banner + balloon, Enrol/Transparency/Consent/Diagnostics windows, single-instance/--quit/--uninstall-cleanup | **Implemented, compiles, untested on Windows** |
| Inno Setup installer | **Written, not built** (needs Windows + Inno Setup) |
| LOCATION, WEB_HISTORY, UDP connections, other users' sessions, enforcement (killing blocked apps), push-token wake-up | **Not implemented** (by design or out of scope) |

## Known limitations

- **Single user session.** The agent runs as a per-user process, so it sees only the session it runs in. Monitoring several Windows accounts means installing "for all users" (HKLM Run) and enrolling each account separately: each account has its own data directory and token. A LocalSystem service for machine-wide SESSION/USB was deliberately left out to keep the design simple and visible.
- **The user can stop it.** The user can exit the agent from the tray or disable it in Startup apps. This is intentional (transparency); the admin sees the device go offline.
- **Uninstall cleanup scope.** In an "all users" install run by a different admin account, `--uninstall-cleanup` acts on the installing account's `%LOCALAPPDATA%`. Other accounts' data directories remain until removed manually (their tokens stop working once the admin revokes the device).
- **Print data quality.** The WMI print fallback is polled and can miss sub-second jobs, and page counts are unreliable. Enable the PrintService log for accurate data.
- **Toasts can be suppressed.** Balloon/toast notifications can be suppressed by Focus Assist. The screenshot path also shows the top-most banner; `SHOW_MESSAGE` uses only the balloon (it also lands in Action Center).
- **Idle detection is global.** `GetLastInputInfo`'s idle detection is global to the session; media playback without input is counted as idle after 3 min.
- **Single-file extraction.** The self-contained single-file exe extracts its native SQLite library into a temp folder on first run (standard .NET behaviour).
