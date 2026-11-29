# Environment audit

Audit date: **2026-11-29**. Every item below was checked with a real command
(`<tool> --version`, `command -v`, `ls`) in this session. Nothing is listed as
available because it appears on a wish-list. Secrets and configuration files
were **not** read; only tool names, versions and paths were collected.

> **Where this ran.** This is a Claude Code **cloud container** (ephemeral Linux
> VM), not your personal computer. Anything installed here disappears when the
> container is reclaimed, unless it is part of the environment's setup script
> (the `reverse-eng` environment already installs REA automatically). Your own
> machine may have a different toolset — run `scripts/audit-environment.sh`
> there to get the same report for it.

## 1. System

| Item | Value |
|---|---|
| OS | Ubuntu 24.04.5 LTS (Noble Numbat) |
| Kernel | Linux 6.18.44 x86_64 |
| CPU | Intel Xeon @ 2.30 GHz, 4 vCPU |
| RAM | 15 GiB (≈14 GiB free at audit time) |
| Disk | 60 GB available to this session |
| Init | No systemd (services started with `service …`) |
| KVM / GPU | Not available → no Android emulator, no iOS simulator |

## 2. Languages, runtimes and build tools

| Tool | Version | Location | Works | Use in project |
|---|---|---|---|---|
| Node.js | 22.23.5 | `/opt/node22/bin/node` (also `/opt/node24`) | ✅ | Backend (NestJS), dashboard (Next.js) |
| npm / pnpm / yarn | 10.9.9 / 10.28.0 / 1.22.22 | `/opt/node22/bin` | ✅ | Package management |
| Bun | 1.4.4 | `~/.bun/bin/bun` | ✅ | Not used (npm chosen for reproducibility) |
| TypeScript (global) | 6.0.2 | npm global | ✅ | Projects pin their own 5.x |
| Python | 3.13.18 | `/usr/local/bin/python3` | ✅ | Helper scripts; FastAPI considered, not chosen |
| pip / uv / poetry | 24.0 / 0.11.32 / 2.4.3 | | ✅ | — |
| Python packages | pytest 9.1.1, uvicorn 0.54.0, pydantic 2.13.5 | | ✅ | — |
| Java (OpenJDK) | 21.0.13 | `/usr/lib/jvm/java-21-openjdk-amd64` (`JAVA_HOME` set) | ✅ | Android build, JADX, APKTool |
| Gradle | 8.14.3 (Kotlin 2.0.21 embedded) | `/opt/gradle` | ✅ | Android build |
| Maven | 3.9.11 | `/opt/maven` | ✅ | — |
| Go | 1.24.7 | `/usr/local/go` | ✅ | — |
| Rust / Cargo | 1.97.0 | `~/.cargo/bin` | ✅ | — |
| GCC / Clang | 13.3.0 / 18.1.3 | `/usr/bin` | ✅ | Native deps (argon2) |
| CMake / Make | 3.28.3 / 4.3 | `/usr/bin` | ✅ | — |
| Ruby | 3.1.6 / 3.2.6 / 3.3.6 | `/opt/ruby-*` (rbenv) | ✅ | — |
| Kotlin CLI (`kotlinc`) | — | missing | ❌ | Not needed: Gradle compiles Kotlin |
| **.NET SDK** | — → **8.0.428 installed** | `/opt/dotnet` | ✅ | Windows agent (core + tests on Linux, WPF compiled with `EnableWindowsTargeting`) |
| **Swift** | — → **6.1.2 installed** | `/opt/swift/usr/bin` | ✅ | iOS core package (`CustosKit`) builds and tests on Linux |
| **Android SDK** | — → **installed** (cmdline-tools, platform-tools, android-35, build-tools 35.0.0) | `/opt/android-sdk` | ✅ | Android build. Licence accepted by you on 2026-11-29 |
| Android Studio | — | missing | ❌ | Not needed for CLI builds |
| Xcode / `xcodebuild` | — | impossible on Linux | ❌ | iOS app & extensions must be built on a Mac |
| Visual Studio / MSBuild (Windows) | — | impossible on Linux | ❌ | WPF agent compiles here, must be **run/tested on Windows** |
| mono | — | missing | ❌ | Not needed |

## 3. Data stores, servers, containers

| Tool | Version | Location | State | Use |
|---|---|---|---|---|
| PostgreSQL server + client | 16.15 | `/usr/lib/postgresql/16/bin` | ✅ installed, was stopped → started with `service postgresql start` | Primary database |
| Redis | 7.0.15 | `/usr/bin/redis-server` | ✅ installed, was stopped → started | Rate-limit store |
| Docker CLI | 29.9.3 | `/usr/bin/docker` | ⚠️ daemon not running (no systemd) | `infrastructure/docker-compose.yml` is for your server |
| Podman / kubectl | — | missing | ❌ | Not needed |
| MySQL / MongoDB / SQLite CLI | — | missing | ❌ | Not needed (SQLite is embedded in the Windows agent via NuGet) |
| nginx / Caddy | — | missing | ❌ | Caddy is used inside docker-compose for TLS |
| OpenSSL / curl / jq | 3.0.13 / 8.5.0 / 1.7 | `/usr/bin` | ✅ | Key generation, smoke tests |
| Chromium + Playwright | 1.63.0 | `/opt/pw-browsers` | ✅ | Dashboard e2e tests |

## 4. Reverse-engineering & security tools

| Tool | Version | Location | Works | Commands | Use in project |
|---|---|---|---|---|---|
| **REA (rea-agents)** | 6.10.1 | npx cache; MCP server `rea` registered in Claude Code | ✅ 263 MCP tools | `rea doctor`, `rea mcp`, MCP tools (`inspect_apk_signature`, `inspect_pe_imports`, `inspect_android_package`, `decode_android_resources`, `inspect_binary_hardening`, `inspect_artifact`, …) | Static analysis of **our own** APK/EXE builds: signatures, manifest, permissions, PE imports, hardening |
| **JADX** | — → **1.5.3 installed** | `/opt/re-tools/jadx/bin/jadx` | ✅ | `jadx -d out app.apk` | Decompile our own APK to verify no secrets / debug code ship |
| **jadx-headless-mcp** | — → **0.7.1 installed** (SHA-256 verified) | `/opt/re-tools/jadx-headless-mcp-0.7.1-all.jar` | ✅ | used by REA via `REA_JADX_MCP_JAR` | REA's APK class/manifest inspection |
| **APKTool** | — → **2.12.1 installed** | `/opt/re-tools/apktool.jar` | ✅ | `java -jar apktool.jar d app.apk` | Decode resources/manifest of our APK |
| ADB / Fastboot | 1.0.41 (platform-tools 35) | `/opt/android-sdk/platform-tools` | ✅ binary works; no device attached | `adb devices`, `adb install` | Install/test on a real phone connected to **your** machine |
| GDB / LLDB | 15.1 / 18.1.3 | `/usr/bin` | ✅ | | Native debugging |
| objdump / readelf / strings | binutils 2.42 | `/usr/bin` | ✅ | | Binary inspection |
| strace | 6.8 | `/usr/bin` | ✅ | | Syscall tracing |
| file | 5.45 | `/usr/bin` | ✅ | | File-type identification |
| Ghidra | — | missing | ❌ | | Not installed (large; not needed for our own managed/Kotlin builds). REA can use it if `GHIDRA_INSTALL_DIR` is set |
| IDA / IDA Free | — | missing | ❌ | | Commercial; not needed |
| Frida / Objection | — | missing | ❌ | | Only useful for dynamic testing on a real device you own; not installed |
| MobSF | — | missing | ❌ | | Optional; REA + JADX cover the static checks we need |
| Burp Suite | — | missing | ❌ | | Commercial GUI; mitmproxy is the free alternative if needed |
| Wireshark / tshark / tcpdump | — | missing | ❌ | | Not needed: we test our own API with e2e tests |
| mitmproxy | — | missing | ❌ | | Optional, for inspecting **our** agents' TLS traffic in a lab |
| radare2 / rizin / Cutter | — | missing | ❌ | | REA's rizin tools need it; not needed for this project |
| binwalk / yara / upx / dex2jar | — | missing | ❌ | | Not needed |
| semgrep / bandit / trivy | — | missing | ❌ | | Recommended for CI on your server (`npm audit` used here) |
| apksigner / zipalign / aapt2 | 35.0.0 | `/opt/android-sdk/build-tools/35.0.0` | ✅ | `apksigner verify --print-certs app.apk` | Signature verification of our APK |

What was **installed** in this session (only tools that were missing and are needed):
Android SDK (licence accepted by you), .NET 8 SDK, Swift 6.1.2, JADX 1.5.3,
jadx-headless-mcp 0.7.1, APKTool 2.12.1. Nothing was installed twice.

## 5. Claude Code resources

| Resource | Status | Relevance |
|---|---|---|
| MCP `rea` | ✅ connected | Used for analysis of our own builds (§12 of the brief) |
| MCP `Claude_Docs`, `Composio`, `github` (repo-scoped), `aws-mcp` | ✅ available | Not needed for the build itself |
| MCP Atlassian, Linear, Notion, Slack, Figma, Datadog, … | ⚠️ need sign-in | Not used |
| MCP `aws-devops-agent`, `asana` | ❌ failed to connect | Not used |
| Skills | 200+ (engineering, OWASP, testing, UX, Docker, AWS, design…) | `owasp-security`, `api-design`, `testing-tdd`, `e2e-testing`, `typescript-best-practices`, `swift-best-practices`, `kotlin-best-practices`, `csharp-best-practices` guided the code |
| Subagents | ✅ | Four parallel agents built Android, iOS, Windows and the dashboard in separate directories |

## 6. Project state before this work

The repository was **empty** (no commits). Nothing was overwritten.

## 7. Recommendations

1. **Run the audit script on your own machine** (`scripts/audit-environment.sh`) — that is where you will have a real phone (ADB), Windows, or a Mac.
2. **iOS needs a Mac with Xcode 16+** and a paid Apple Developer account (FamilyControls entitlement and APNs both require it).
3. **Windows agent must be smoke-tested on Windows 10/11** — it compiles here but WPF, WMI and Win32 APIs cannot execute on Linux.
4. **Self-host on a small Linux server or a home mini-PC** with `infrastructure/docker-compose.yml` (PostgreSQL + Redis + API + dashboard + Caddy for automatic HTTPS). No paid services are required.
5. Optional RE additions only if you need them later: Ghidra (free) for native code, mitmproxy (free) to inspect your own agents' traffic in a lab.
6. To let REA use the JADX/APKTool installed here in future sessions, add `REA_JADX_MCP_JAR` and `REA_APKTOOL_COMMAND` to the REA registration (or the environment setup script).
