#!/usr/bin/env bash
# Read-only environment audit (tools, versions, paths). Reads no config files or secrets.
# Usage: scripts/audit-environment.sh > audit.txt
export PATH="$PATH:/opt/dotnet:/opt/swift/usr/bin:/opt/android-sdk/platform-tools:/opt/re-tools/jadx/bin"
echo "## SYSTEM"; cat /etc/os-release | head -4; uname -srm; nproc; lscpu | grep -E "Model name|Architecture"; free -h | head -2; df -h / /home /tmp 2>/dev/null
echo "## TOOLS"
v(){ local n=$1; shift; local p; p=$(command -v "$n" 2>/dev/null); if [ -n "$p" ]; then printf '%-16s %-40s ' "$n" "$p"; ( timeout 20 "$@" 2>&1 | head -1 ) ; else printf '%-16s MISSING\n' "$n"; fi; }
v node node --version; v npm npm --version; v npx npx --version; v pnpm pnpm --version; v yarn yarn --version; v bun bun --version; v deno deno --version
v python3 python3 --version; v pip3 pip3 --version; v uv uv --version; v poetry poetry --version
v java java -version; v javac javac -version; v kotlin kotlin -version; v kotlinc kotlinc -version; v gradle gradle --version; v mvn mvn -v
v sdkmanager sdkmanager --version; v adb adb version; v fastboot fastboot --version; v emulator emulator -version; v avdmanager avdmanager --help
v dotnet dotnet --version; v mono mono --version; v swift swift --version; v xcodebuild xcodebuild -version; v go go version; v rustc rustc --version; v cargo cargo --version; v gcc gcc --version; v clang clang --version; v cmake cmake --version; v make make --version
v git git --version; v gh gh --version; v docker docker --version; v podman podman --version; v kubectl kubectl version --client
v psql psql --version; v postgres postgres --version; v pg_ctl pg_ctl --version; v redis-server redis-server --version; v redis-cli redis-cli --version; v mysql mysql --version; v sqlite3 sqlite3 --version; v mongod mongod --version
v nginx nginx -v; v caddy caddy version; v openssl openssl version; v curl curl --version; v jq jq --version
v jadx jadx --version; v jadx-gui jadx-gui --version; v apktool apktool --version; v ghidraRun ls; v analyzeHeadless ls; v idat64 ls; v ida64 ls; v frida frida --version; v frida-ps frida-ps --version; v objection objection version; v mobsf ls
v burpsuite ls; v wireshark wireshark --version; v tshark tshark --version; v tcpdump tcpdump --version; v mitmproxy mitmproxy --version; v mitmdump mitmdump --version
v r2 r2 -v; v radare2 radare2 -v; v rizin rizin -v; v cutter cutter --version; v gdb gdb --version; v lldb lldb --version; v objdump objdump --version; v readelf readelf --version; v strings strings --version; v binwalk binwalk --help; v yara yara --version; v nmap nmap --version; v strace strace -V; v ltrace ltrace -V; v file file --version; v upx upx --version; v dex2jar d2j-dex2jar.sh; v apksigner apksigner --version; v zipalign zipalign; v aapt aapt version; v aapt2 aapt2 version; v bundletool bundletool version; v semgrep semgrep --version; v bandit bandit --version; v trivy trivy --version; v playwright npx playwright --version; v chromium chromium --version
echo "## PY PKGS"; pip3 list 2>/dev/null | grep -iE "frida|objection|mitm|androguard|lief|capstone|unicorn|angr|pwntools|r2pipe|rzpipe|fastapi|django|flask|sqlalchemy|pytest|uvicorn|pydantic|psycopg|redis|celery|alembic" 
echo "## NPM GLOBAL"; npm ls -g --depth=0 2>/dev/null
echo "## SERVICES"; (ss -ltnp 2>/dev/null || netstat -ltnp 2>/dev/null) | head -20
