# Custos — web dashboard

Admin dashboard for Custos, a private, self-hosted and **transparent** device-management /
parental-control platform. It has a single administrator account (no public sign-up) and talks
only to the Custos backend (`../backend`). The binding contract is
[`docs/API_DOCUMENTATION.md`](../docs/API_DOCUMENTATION.md): §1.1 for auth, §4 for the admin
API and §5 for realtime.

UI language: Romanian. Stack: Next.js 15 (App Router) with React 19, strict TypeScript,
Tailwind CSS v4, TanStack Query, socket.io-client, Leaflet/react-leaflet (OpenStreetMap),
Recharts and qrcode.

## Quick start

```bash
export PATH=/opt/node22/bin:$PATH
cp .env.example .env.local        # adjust BACKEND_URL if the API is not on :4000
npm ci
npm run dev                        # http://localhost:3000  (backend must run on BACKEND_URL)
```

Production:

```bash
BACKEND_URL=http://localhost:4000 npm run build   # BACKEND_URL is read at BUILD time
TILE_URL=https://tile.openstreetmap.org/{z}/{x}/{y}.png npm start   # TILE_* read at runtime
```

The backend must allow the dashboard origin: set `DASHBOARD_ORIGIN` and `PUBLIC_BASE_URL` in the
backend config. Over plain `http://` (dev only) set `COOKIE_SECURE=false`, because
browsers drop `Secure` cookies on non-localhost http origins.

## Environment variables

| Variable | When read | Default | Purpose |
|---|---|---|---|
| `BACKEND_URL` | **build** (`next build` writes rewrites into the build output) | `http://localhost:4000` | Target of the `/api/*` proxy, including socket.io polling and the WebSocket upgrade. Not used when a reverse proxy routes `/api/*` straight to the backend, as `infrastructure/Caddyfile` does. |
| `TILE_URL` | runtime (every request) | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | XYZ tile template, e.g. a self-hosted tile server. Its origin is added to the CSP `img-src` automatically. `{s}` becomes `*.` in the CSP. |
| `TILE_ATTRIBUTION` | runtime | OSM attribution | Map attribution HTML. This is admin configuration, never user data. |
| `NEXT_PUBLIC_TILE_URL` / `NEXT_PUBLIC_TILE_ATTRIBUTION` | build | — | Build-time fallbacks for the two variables above. |
| `NEXT_PUBLIC_SOCKET_URL` | build | empty (same origin) | Only needed if socket.io is served from another origin. It is added to the CSP `connect-src`. |
| `NEXT_DIST_DIR` | build/start | `.next` | Build output folder. The mock e2e run uses `.next-e2e`. |

> Note for `infrastructure/docker-compose.yml`: the compose file sets `NEXT_PUBLIC_TILE_URL` at
> **runtime**, and Next ignores that for the client bundle. The dashboard now reads `TILE_URL` at runtime, so
> rename the variable to `TILE_URL` there (or pass it as a build arg) to make a custom tile server take effect.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Dev server on :3000 |
| `npm run build` / `npm start` | Production build / server on :3000 |
| `npm run lint` | ESLint (`next/core-web-vitals` + `next/typescript`, `react/no-danger`), zero warnings allowed |
| `npm run typecheck` | `tsc --noEmit` (strict, `noUncheckedIndexedAccess`) |
| `npm test` | Vitest unit and component tests (jsdom, Testing Library, MSW) |
| `npm run test:e2e` | Playwright against a **running** dashboard and backend (see below) |
| `npm run test:e2e:mock` | Playwright against the **mock** backend, which Playwright starts itself |
| `npm run mock:backend` | Starts the mock API on :4100 for UI work without the real backend |

## Architecture

```
src/
  middleware.ts            per-request CSP nonce (+ x-nonce header for the root layout)
  app/
    layout.tsx             root: theme bootstrap script (nonce), providers, runtime tile config
    login/                 credentials → TOTP step (or recovery code); safe ?next= redirect
    (app)/layout.tsx       authenticated shell (sidebar, mobile drawer, realtime provider)
    (app)/page.tsx         Prezentare generală (GET /dashboard/summary)
    (app)/devices/         list + pairing dialog; [id] with 8 tabs (?tab=…) in [id]/tabs/*
    (app)/geofences/       map click to place, radius slider, CRUD, device assignment
    (app)/notifications/   unread filter, mark one / all read, cursor pagination
    (app)/audit/           audit log table, action filter, cursor pagination
    (app)/settings/        retention/alerts/timezone, password, TOTP setup/disable, sessions
  lib/
    api.ts                 typed fetch wrapper (CSRF, refresh-once, errors → Romanian)
    queries.ts             TanStack Query hooks + query keys
    realtime.tsx           socket.io /admin → cache updates + toasts
    types.ts labels.ts format.ts policy-form.ts geofence.ts csp.ts platform-notes.ts
  components/              ui primitives, charts (lazy), map (client-only), QR, pairing dialog
tests/
  unit/                    Vitest
  e2e/                     Playwright specs
  mock-backend/server.mjs  MOCK API (test fixture only)
```

**Same-origin model.** The browser only ever calls `/api/v1/...` on the dashboard origin. Next
rewrites `/api/*` to `BACKEND_URL`, or in production Caddy routes it. The `httpOnly`
cookies `custos_at` / `custos_rt` are therefore first-party and `SameSite=Strict` works. Socket.IO uses
`path: /api/socket.io`, namespace `/admin`, and authenticates with the same cookie.

**API client (`src/lib/api.ts`).**
- Every request uses `credentials: "include"`.
- Non-GET requests send `X-CSRF-Token` with the value of the readable `custos_csrf` cookie.
- On a 401 the client calls `POST /auth/refresh` once. The refresh is shared by concurrent
  callers. The client then retries the original request.
- If the refresh fails, it redirects to `/login?next=…`.
- A 401 *after* a successful refresh is treated as an endpoint error and shown to the user, not
  as a logout. Example: a wrong current password on `/auth/password`.
- Known English backend messages are translated to Romanian.

**Realtime.**
- `device.updated` patches the device list and the device detail in the cache. If the device is
  unknown (newly enrolled), the list is invalidated instead.
- `notification.created` invalidates notifications, the summary and the device data, and shows a
  toast.
- `location.created` and `activity.created` invalidate the matching device queries.
- The backend authenticates after the handshake and then disconnects unauthorised sockets.
  When that happens, the client refreshes the session once and reconnects.

**Backend alignment.** Types were checked against the committed backend source. Where the
backend differs from or extends the contract, the UI accepts both shapes:
- `GET /devices/{id}/policy` returns `geofenceIds` instead of `geofences`.
- `stats.events24h`.
- Notifications and summary activity embed `device: { id, name, platform }`.
- Settings include a read-only `organizationName`. It is not sent back on `PUT`, because the
  backend rejects unknown fields.
- Audit-log retention has a minimum of 30 days.
- `CAPTURE_SCREENSHOT` also requires `policy.screenshotOnDemand`.

## Security

- Tokens are never readable by JS and never stored in `localStorage`/`sessionStorage`. The only
  `localStorage` key is the theme preference (`custos-theme`). The e2e suite checks both points.
- All user and device data is rendered through React escaping. There is no
  `dangerouslySetInnerHTML`, and lint enforces `react/no-danger`. Map tooltips are React
  children. A unit test renders `<img onerror>` / `<script>` payloads and asserts they stay
  text. The only HTML strings are the admin-configured tile attribution and Leaflet's own prefix.
- **CSP** (from middleware, with a fresh nonce per request):
  - `default-src 'self'`
  - `script-src 'self' 'nonce-…' 'strict-dynamic'`. `'unsafe-eval'` is added in dev only.
  - `style-src 'self' 'unsafe-inline'`. Leaflet and Recharts position elements with inline
    `style` attributes.
  - `img-src 'self' data: blob: <tile origin>`
  - `connect-src 'self'`, plus `ws:`/`wss:` in dev for HMR.
  - `frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'`
- **Other headers:** `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`
  (map tiles alone use `strict-origin-when-cross-origin`, as required by the OSM tile policy),
  a restrictive `Permissions-Policy` and COOP. `X-Powered-By` is removed.
- Post-login redirects only accept same-origin relative paths: `//`, `/\` and absolute URLs are
  rejected.
- Destructive actions need confirmation. Deleting a device requires typing its exact name.

## Platform limitations surfaced in the UI

- **iOS:**
  - No per-app usage (Utilizare tab warning).
  - No installed-app inventory (Aplicații tab warning).
  - Limits and blocking depend on Screen Time / Family Controls.
  - Background location frequency is decided by the OS.
- **Android:** app blocking and limits are *advisory*: the agent overlays a warning that the
  user can bypass. This is noted in the Reguli tab.
- **Windows only:**
  - Screenshots need SCREENSHOTS consent and `screenshotOnDemand` in the policy. The user is
    notified at every capture, and every image view is audited.
  - Watched folders need FILES consent.
- If a scope is not consented, the matching tab or control says so and nothing is requested.

## E2E tests (Playwright)

Chromium is not downloaded. The config uses `CHROME_PATH`, falling back to `/usr/bin/google-chrome`
or `/usr/bin/chromium`. Do **not** run `playwright install`.

### Against the real backend (for the lead)

1. Start the backend, e.g. `cd ../backend && npm run dev` on :4000, with
   `DASHBOARD_ORIGIN=http://localhost:3000` and `COOKIE_SECURE=false`.
2. Create the admin: `CUSTOS_ADMIN_PASSWORD='…' npm run admin:create -- --email admin@example.test --name Admin`.
3. Build and start the dashboard: `BACKEND_URL=http://localhost:4000 npm run build && npm start`.
4. Run the suite:
   ```bash
   E2E_BASE_URL=http://localhost:3000 \
   E2E_ADMIN_EMAIL=admin@example.test E2E_ADMIN_PASSWORD='…' \
   npm run test:e2e
   ```
   - If the admin has 2FA enabled, also set `E2E_TOTP_SECRET=<base32>`. The suite then
     generates TOTP codes itself.
   - Optional: set `E2E_ALLOW_ENROLL=1` to also enroll and then purge a synthetic device
     through the device API. This checks live updates over socket.io.

**Use a test instance.** The suite does the following:
- Creates pairing codes and sends `SYNC_NOW` commands to the first active device.
- Saves and restores one policy limit and one retention value.
- Creates and then deletes a geofence.
- Marks notifications read.
- Opens and cancels the 2FA setup.
- Never deletes or revokes existing devices: the delete dialog is opened and cancelled.

Tests that need a device skip themselves when none is enrolled.

### Against the mock backend

`npm run test:e2e:mock` starts `tests/mock-backend/server.mjs` on :4100. That server is a
**fake** in-memory API with synthetic fixture data. It is **not** the real backend. Playwright
then builds the dashboard into `.next-e2e` with `BACKEND_URL=http://localhost:4100` and serves it
on :3100.

## Status (honest)

Results from the last run on 2026-11-29:

| Check | Result |
|---|---|
| `npm run lint` | passes, 0 warnings |
| `npm run typecheck` (`tsc --noEmit`) | passes |
| `npm test` (Vitest) | 4 files, 41 tests passed |
| `npm run build` | passes (9 routes + middleware) |
| Playwright vs **real backend** (`../backend` source, isolated Postgres DB, seeded through the device API; `E2E_ALLOW_ENROLL=1`) | 31 passed, 2 skipped (both mock-only) |
| Playwright vs **mock backend** (`npm run test:e2e:mock`) | 32 passed, 1 skipped (real-backend-only enrol test) |

| Area | Tested how |
|---|---|
| API client (CSRF, refresh-once, shared refresh, redirect, errors) | unit |
| Formatters, CSP builder, form validators, open-redirect guard, screenshot gating | unit |
| Login + TOTP + recovery code UI | component (MSW). TOTP against the real backend: **untested**, because the test admin had no 2FA |
| Pairing dialog, overview empty states, XSS-safe rendering, delete confirmation, realtime cache | component |
| Login/logout, cookies httpOnly, no tokens in storage, CSP and no CSP violations, CSRF header | e2e (real + mock) |
| Devices list, pairing QR, all 8 detail tabs, commands, screenshots gallery, policy save, JSON export, CSV report | e2e (real + mock) |
| Geofence create (map click) and delete, notifications, audit, settings, sessions, 2FA setup screen | e2e (real + mock) |
| Socket.io connection through the Next proxy (polling → WebSocket upgrade) and live enrol notification | e2e (real) |
| 375 px layout without horizontal scroll, mobile drawer, theme toggle | e2e (3 pages measured) |
| Actually enabling/disabling 2FA, changing the password, revoking a device, deleting a device, revoking another session | **untested end-to-end** (implemented; only validation and confirmation UI are tested) |
| Screen-reader pass, colour contrast audit | **untested** (labels, focus rings, native `<dialog>` focus trap, skip link are implemented) |
| Safari/Firefox | **untested** (Chrome only) |
