# Security

## Threat model (short)

| Asset | Threat | Control |
|---|---|---|
| Admin account | Credential stuffing, brute force | argon2id; generic errors + timing equalisation; 5 failures → 15-min lock; strict per-IP rate limit on auth routes; TOTP 2FA with single-use recovery codes; security notifications |
| Admin session | Token theft, CSRF, XSS | 15-min JWT access token; opaque 30-day refresh token rotated on every use and stored hashed; httpOnly + Secure + SameSite=Strict cookies; CSRF double-submit header on every state change; session revocation checked on every request; strict CSP |
| Device channel | Spoofed device, replay | Random 384-bit device token, only SHA-256 stored; single-use, 15-min pairing codes; idempotent ingest; timestamp sanity window (−30 days / +10 min) |
| Monitored data | DB/backup leak | AES-256-GCM field encryption + encrypted screenshot files; encrypted backups; TLS everywhere |
| Data subjects | Covert or excessive collection | Consent records per scope, server-side consent enforcement (403), closed event schemas (unknown fields rejected), visible agents, self-disconnect, export & erasure |
| Audit trail | Tampering | `AuditLog` UPDATE blocked by a database trigger; every admin action and sensitive read (screenshot view, export) audited |
| API | Injection, abuse | Prisma parameterised queries (no raw SQL with input); DTO validation with whitelist + forbid unknown; enum/UUID parsing for query params; body size limit 1 MB; upload limit 8 MB with magic-byte check; global + per-route rate limiting backed by Redis |
| Reports | CSV formula injection | Cells starting with `= + - @` are prefixed with `'` |

## Implemented controls (checklist from the brief)

| Requirement | Implementation | Tested |
|---|---|---|
| HTTPS/TLS | Caddy with automatic Let's Encrypt; HSTS; `COOKIE_SECURE=true` in production | Config only (needs a real domain) |
| Encryption of sensitive data / stored data | `CryptoService` AES-256-GCM, encrypted screenshot files (0600) | ✅ unit + e2e |
| Secure authentication | argon2id, lockout, generic errors | ✅ e2e |
| Two-factor authentication | TOTP (RFC 6238) + 10 recovery codes | ✅ e2e |
| Role-based access | ADMIN (full) / VIEWER (read-only) | ✅ e2e |
| JWT / secure sessions | HS256 access JWT + rotating hashed refresh sessions | ✅ e2e (rotation + reuse rejection + logout revocation) |
| Rate limiting | `@nestjs/throttler` + Redis/memory hybrid store | ✅ unit (storage) |
| SQL injection | Prisma; malicious query values rejected by enum parsing | ✅ e2e |
| CSRF | Double-submit cookie/header for cookie-authenticated writes | ✅ e2e |
| XSS | JSON-only API; strict CSP via helmet; React escaping in dashboard; uploads checked by magic bytes | ✅ e2e (non-image upload rejected) |
| Data validation | class-validator DTOs + closed per-type event schemas | ✅ unit + e2e |
| Logging & audit | `AuditService`, append-only at DB level | ✅ e2e |
| Backup | `scripts/backup.sh` (pg_dump + storage, gpg, rclone off-site), `scripts/restore.sh` | Script syntax checked; needs a running Docker host |
| Retention policies | Daily job, configurable per category | ✅ e2e |
| Deletion on request | `DELETE /devices/{id}` purges rows + files | ✅ e2e |
| Consent management | ConsentRecord history, `PUT /device/consent`, 403 enforcement | ✅ e2e |
| No plaintext passwords | argon2id only | ✅ e2e |

## Secrets

- `DATA_ENCRYPTION_KEY` and `JWT_SECRET` come from the environment, are validated at startup (length), and never logged. Generate with `scripts/generate-secrets.sh`.
- **Back up `DATA_ENCRYPTION_KEY` separately** (password manager). Losing it makes encrypted fields and screenshots unrecoverable; key rotation would require re-encrypting (not yet automated — see ROADMAP).
- `.env` files are git-ignored; only `.env.example` files are committed.

## Agent security

- Device tokens stored in Android Keystore-backed storage, iOS Keychain, Windows DPAPI.
- On **410** agents wipe token + queue.
- Agents can pin the server's SPKI hash (optional configuration).

## Reporting

This is a private project. Report issues to the repository owner privately.

## Legal note (Romania / EU)

Monitoring another adult's device without their informed consent is a criminal
offence (Codul penal art. 226, 302) and a GDPR violation. Parents may supervise
minors proportionately; employers need a legal basis, prior information and a
DPIA. Custos records consent and keeps agents visible precisely so it can only
be used lawfully.
