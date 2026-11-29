# Deployment & production readiness

## Topology

`infrastructure/docker-compose.yml` runs five containers on one private
network; only Caddy exposes ports 80/443.

| Service | Image | Persistent volume |
|---|---|---|
| caddy | `caddy:2-alpine` | `caddy_data` (certificates) |
| dashboard | built from `dashboard/` | — |
| api | built from `backend/` (runs `prisma migrate deploy` on start) | `storage` (encrypted screenshots) |
| postgres | `postgres:16-alpine` | `pgdata` |
| redis | `redis:7-alpine` (no persistence, LRU 64 MB) | — |

## Production checklist

- [ ] `CUSTOS_DOMAIN` points at the server; ports 80/443 reachable (certificate issuance).
- [ ] `infrastructure/.env` is `chmod 600`, secrets generated with `scripts/generate-secrets.sh`, `DATA_ENCRYPTION_KEY` stored offline.
- [ ] Admin created with the CLI; **2FA enabled**; recovery codes stored.
- [ ] Nightly `scripts/backup.sh` in cron; one restore tested; off-site copy configured.
- [ ] Host: automatic security updates, SSH key-only login, firewall allowing only 22/80/443, full-disk encryption if the machine is physically accessible to others.
- [ ] Retention settings reviewed in **Settings** (defaults: activity 90 d, locations 30 d, screenshots 14 d).
- [ ] Optional: FCM / APNs credentials for instant command delivery (agents otherwise poll on heartbeat).
- [ ] Optional: self-hosted map tiles (`TILE_URL`) if you prefer not to load tiles from openstreetmap.org (their tile policy allows light personal use).

## Updating

```bash
cd /opt/custos && git pull && docker compose -f infrastructure/docker-compose.yml --env-file infrastructure/.env up -d --build
```

Migrations run automatically when the API container starts. Take a backup first.

## Monitoring the server itself

- `GET /api/v1/health` → `{status, database, redis, version}` (used by the container healthcheck; point an uptime monitor at it).
- Logs: `docker compose … logs -f api` (JSON access logs from Caddy).

## Costs

| Item | Cost |
|---|---|
| Software (all components) | 0 — open-source stack |
| Server | your existing machine, or a small VPS (typically a few €/month) |
| Domain | optional free dynamic-DNS name, or a paid domain |
| TLS certificates | 0 (Let's Encrypt) |
| Maps | 0 (OpenStreetMap tiles; self-hosting tiles is also free) |
| FCM push | 0 (needs a Google/Firebase project) |
| APNs / iOS distribution | Apple Developer Program, USD 99/year — **unavoidable for iOS** (FamilyControls entitlement and push both require it) |

## Not yet validated in production

The Docker images and compose file were validated syntactically
(`docker compose config`) but not started here, because this build container
has no Docker daemon. Build and start them on your server before relying on them.
