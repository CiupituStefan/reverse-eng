# Installation

Two paths: **A. Self-hosted server** (production, recommended) and **B. local
development** (see DEVELOPMENT.md).

## A. Self-hosted server

### Requirements

- A Linux machine you control, reachable from your phones/laptops: a cheap VPS (1 vCPU, 1–2 GB RAM, 20 GB disk) or a home mini-PC/NAS with a port forward. No other paid service is needed.
- A domain or subdomain pointing at it (e.g. `custos.example.ro`) — needed for free HTTPS certificates. A free dynamic-DNS name works.
- Docker Engine 24+ with the Compose plugin.
- Ports 80 and 443 open.

### Steps

```bash
git clone https://github.com/CiupituStefan/reverse-eng.git /opt/custos
```

```bash
cd /opt/custos && cp infrastructure/.env.example infrastructure/.env && chmod 600 infrastructure/.env
```

```bash
scripts/generate-secrets.sh
```

Paste the three generated values plus `CUSTOS_DOMAIN` (and optionally `ACME_EMAIL`) into `infrastructure/.env`. Store `DATA_ENCRYPTION_KEY` in your password manager.

```bash
docker compose -f infrastructure/docker-compose.yml --env-file infrastructure/.env up -d --build
```

Create your administrator account (you will be asked for the password; it is never echoed or logged):

```bash
docker compose -f infrastructure/docker-compose.yml --env-file infrastructure/.env exec api node dist/cli/create-admin.js --email you@example.ro --name "Your Name"
```

Open `https://custos.example.ro`, log in, then **Settings → Security → enable 2FA** immediately.

### Backups

```bash
sudo crontab -e
```

Add: `30 2 * * * /opt/custos/scripts/backup.sh >> /var/log/custos-backup.log 2>&1`.
Set `BACKUP_PASSPHRASE` and optionally `RCLONE_REMOTE` (e.g. your NAS) in `infrastructure/.env` for encrypted off-site copies. Test a restore once with `scripts/restore.sh`.

## Connecting devices

In the dashboard: **Devices → Add device** → a code and QR appear (valid 15 minutes).

| Platform | How |
|---|---|
| Android | Install the APK (`android/app/build/outputs/apk/…`, or build it — see android/README.md). Open Custos, scan the QR or type server + code, read the notice with the device user, tick scopes, grant the requested permissions (Usage access is granted in system settings). |
| Windows | Run the installer (see windows/README.md). The enrolment window opens; enter server + code; the device user ticks scopes. The tray icon stays visible. |
| iOS | Build with Xcode on a Mac (see ios/README.md). Requires a paid Apple Developer account and Apple's FamilyControls entitlement for distribution. |

The device user can always open the app to see what is collected, change consent or disconnect.

## Recovering admin access

```bash
docker compose -f infrastructure/docker-compose.yml --env-file infrastructure/.env exec api node dist/cli/create-admin.js --email you@example.ro --reset
```

This sets a new password and revokes all sessions (2FA stays enabled — keep your recovery codes).
