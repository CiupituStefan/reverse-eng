/**
 * MOCK BACKEND — FOR DASHBOARD TESTS ONLY.
 *
 * A tiny in-memory imitation of the Custos admin API (docs/API_DOCUMENTATION.md §4/§5)
 * used to validate the Playwright specs and for UI development without the real
 * NestJS backend. It is NOT the backend, has no persistence and no real security.
 * All data below is synthetic test fixture data.
 *
 *   node tests/mock-backend/server.mjs          # listens on MOCK_PORT (default 4100)
 *   MOCK_MFA=1 …                                 # admin has TOTP enabled (code 123456)
 *   MOCK_AT_TTL_MS=5000 …                        # short access-token lifetime (refresh tests)
 */
import { createServer } from "node:http";
import { randomUUID, randomBytes } from "node:crypto";
import { Server as IOServer } from "socket.io";

const PORT = Number(process.env.MOCK_PORT ?? 4100);
const AT_TTL = Number(process.env.MOCK_AT_TTL_MS ?? 15 * 60 * 1000);
export const ADMIN = { email: "admin@custos.test", password: "parola-de-test-123" };
const TOTP = "123456";

// 1x1 PNG (teal pixel)
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkqPpfDwAEmgHKV6m3lQAAAABJRU5ErkJggg==",
  "base64",
);

let db;
function seed() {
  const now = Date.now();
  const iso = (msAgo) => new Date(now - msAgo).toISOString();
  const H = 3600_000;
  const D = 24 * H;
  const dev = (o) => ({
    model: null, osVersion: null, agentVersion: "1.0.0", network: "WIFI", notes: null,
    battery: { level: 0.8, charging: false }, createdAt: iso(10 * D), ...o,
  });
  const devices = [
    dev({ id: "11111111-1111-4111-8111-111111111111", name: "Pixel Test", platform: "ANDROID", model: "Google Pixel 8",
      osVersion: "Android 15", status: "ACTIVE", lastSeenAt: iso(60_000), online: true,
      consentedScopes: ["DEVICE_INFO", "APP_USAGE", "APP_INVENTORY", "LOCATION", "PARENTAL_CONTROLS"] }),
    dev({ id: "22222222-2222-4222-8222-222222222222", name: "Laptop Test", platform: "WINDOWS", model: "ThinkPad",
      osVersion: "Windows 11 23H2", status: "ACTIVE", lastSeenAt: iso(2 * H), online: false, battery: { level: 0.1, charging: false },
      consentedScopes: ["DEVICE_INFO", "APP_USAGE", "SESSIONS", "USB", "FILES", "SCREENSHOTS"] }),
    dev({ id: "33333333-3333-4333-8333-333333333333", name: "iPhone Test", platform: "IOS", model: "iPhone 15",
      osVersion: "iOS 18.1", status: "REVOKED", lastSeenAt: iso(5 * D), online: false, battery: null,
      consentedScopes: ["DEVICE_INFO", "LOCATION"] }),
  ];
  const activity = [];
  for (let i = 0; i < 120; i++) {
    activity.push({
      id: randomUUID(), deviceId: devices[0].id, deviceName: devices[0].name,
      type: i % 3 === 0 ? "BATTERY" : "APP_USAGE",
      occurredAt: iso(i * 30 * 60_000),
      endedAt: null,
      data: i % 3 === 0 ? { level: 0.5, charging: false } : { packageName: "com.android.chrome", appName: "Chrome", durationSec: 600 },
    });
  }
  activity.push({ id: randomUUID(), deviceId: devices[1].id, deviceName: devices[1].name, type: "USB", occurredAt: iso(H),
    data: { kind: "CONNECTED", deviceName: "SanDisk <b>Ultra</b>" } });
  const locations = [0, 1, 2, 3, 4].map((i) => ({
    id: randomUUID(), deviceId: devices[0].id, latitude: 44.4268 + i * 0.002, longitude: 26.1025 + i * 0.003,
    accuracyM: 10, recordedAt: iso((5 - i) * H), source: "GPS",
  }));
  const geofences = [{ id: "99999999-9999-4999-8999-999999999999", name: "Acasă", latitude: 44.4268, longitude: 26.1025,
    radiusM: 150, notifyOnEnter: true, notifyOnExit: true, deviceIds: [devices[0].id], createdAt: iso(3 * D) }];
  const notifications = [
    { id: randomUUID(), type: "BATTERY_LOW", severity: "WARNING", title: "Baterie descărcată: Laptop Test", body: "Nivel 10%",
      deviceId: devices[1].id, deviceName: devices[1].name, readAt: null, createdAt: iso(H) },
    { id: randomUUID(), type: "DEVICE_ENROLLED", severity: "INFO", title: "Dispozitiv înrolat: Pixel Test", body: null,
      deviceId: devices[0].id, deviceName: devices[0].name, readAt: iso(D), createdAt: iso(10 * D) },
  ];
  return {
    devices,
    details: {
      [devices[0].id]: {
        permissions: [
          { name: "PACKAGE_USAGE_STATS", state: "GRANTED", updatedAt: iso(D) },
          { name: "ACCESS_BACKGROUND_LOCATION", state: "DENIED", updatedAt: iso(D) },
        ],
        activeConsent: { id: randomUUID(), policyVersion: "2026-11-01", acceptedBy: "Utilizator Test", acceptedAt: iso(10 * D),
          scopes: devices[0].consentedScopes },
      },
    },
    activity, locations, geofences, notifications,
    applications: { [devices[0].id]: [
      { packageName: "com.android.chrome", appName: "Chrome", version: "131.0", isSystem: false },
      { packageName: "com.android.settings", appName: "Setări", version: "15", isSystem: true },
    ] },
    screenshots: { [devices[1].id]: [{ id: "55555555-5555-4555-8555-555555555555", capturedAt: iso(H), sizeBytes: PNG.length, mimeType: "image/png" }] },
    commands: {},
    policies: {},
    audit: [{ id: randomUUID(), action: "auth.login", actorEmail: ADMIN.email, targetType: null, targetId: null, ip: "127.0.0.1",
      metadata: null, createdAt: iso(H) }],
    settings: { retentionDays: { activity: 90, locations: 30, screenshots: 14, notifications: 90, auditLogs: 365 },
      offlineAlertMinutes: 60, timezone: "Europe/Bucharest" },
    pairing: [],
    mfaEnabled: process.env.MOCK_MFA === "1",
    password: ADMIN.password,
    sessions: new Map(), // rt -> session
    access: new Map(), // at -> { sid, exp }
    mfaTokens: new Map(),
  };
}
db = seed();

// ------------------------------------------------------------------ helpers
const user = () => ({ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", email: ADMIN.email, displayName: "Administrator Test",
  role: "ADMIN", mfaEnabled: db.mfaEnabled, lastLoginAt: new Date().toISOString() });

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k) out[k] = decodeURIComponent(v.join("="));
  }
  return out;
}

function send(res, status, body, headers = {}) {
  if (status === 204) {
    res.writeHead(204, headers);
    return res.end();
  }
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", ...headers });
  res.end(JSON.stringify(body));
}
const err = (res, status, error, message, details) => send(res, status, { statusCode: status, error, message, details });

function issueSession(res, req) {
  const sid = randomUUID();
  const rt = randomBytes(24).toString("base64url");
  const at = randomBytes(24).toString("base64url");
  const csrf = randomBytes(16).toString("base64url");
  db.sessions.set(rt, { id: sid, userAgent: req.headers["user-agent"] ?? null, ip: "127.0.0.1",
    createdAt: new Date().toISOString(), lastUsedAt: new Date().toISOString(), csrf });
  db.access.set(at, { sid, exp: Date.now() + AT_TTL });
  const c = "Path=/; SameSite=Strict";
  res.setHeader("Set-Cookie", [
    `custos_at=${at}; HttpOnly; ${c}`,
    `custos_rt=${rt}; HttpOnly; Path=/api/v1/auth; SameSite=Strict`,
    `custos_csrf=${csrf}; ${c}`,
  ]);
}
function clearCookies(res) {
  res.setHeader("Set-Cookie", ["custos_at", "custos_rt", "custos_csrf"].map((n) => `${n}=; Path=/; Max-Age=0`));
}
function sessionFor(req) {
  const c = parseCookies(req);
  const a = c.custos_at && db.access.get(c.custos_at);
  if (!a || a.exp < Date.now()) return null;
  for (const s of db.sessions.values()) if (s.id === a.sid) return s;
  return null;
}

async function readBody(req) {
  const chunks = [];
  for await (const ch of req) chunks.push(ch);
  if (!chunks.length) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return undefined;
  }
}

function page(list, url, defLimit = 50) {
  const limit = Number(url.searchParams.get("limit") ?? defLimit);
  const cursor = Number(url.searchParams.get("cursor") ?? 0);
  const items = list.slice(cursor, cursor + limit);
  return { items, nextCursor: cursor + limit < list.length ? String(cursor + limit) : null };
}

function policyFor(id) {
  if (!db.policies[id]) {
    db.policies[id] = { version: 1, heartbeatIntervalSec: 300, locationIntervalSec: 900,
      geofenceIds: db.geofences.filter((g) => g.deviceIds.includes(id)).map((g) => g.id),
      appLimits: [], blockedApps: [], downtime: null, watchedFolders: [], screenshotOnDemand: false };
  }
  const p = db.policies[id];
  const { geofenceIds, ...rest } = p;
  return { ...rest, geofences: db.geofences.filter((g) => geofenceIds.includes(g.id))
    .map(({ id: gid, name, latitude, longitude, radiusM }) => ({ id: gid, name, latitude, longitude, radiusM })) };
}

function audit(action, targetType, targetId, metadata) {
  db.audit.unshift({ id: randomUUID(), action, actorEmail: ADMIN.email, targetType, targetId, ip: "127.0.0.1",
    metadata: metadata ?? null, createdAt: new Date().toISOString() });
}

// backend embeds { device: { id, name, platform } } in notifications
const withDevice = ({ deviceName, ...n }) => ({ ...n, device: n.deviceId ? { id: n.deviceId, name: deviceName } : null });

// ------------------------------------------------------------------ routes
async function handle(req, res) {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const path = url.pathname;
  const method = req.method;

  // test-only hooks (not under /api, not reachable via the dashboard rewrite)
  if (path === "/__mock/reset" && method === "POST") {
    db = seed();
    return send(res, 200, { ok: true });
  }
  if (path === "/__mock/emit" && method === "POST") {
    const body = await readBody(req);
    io.of("/admin").emit(body.event, body.payload);
    if (body.event === "notification.created") db.notifications.unshift(body.payload);
    return send(res, 200, { ok: true });
  }
  if (path === "/__mock/expire-access" && method === "POST") {
    for (const v of db.access.values()) v.exp = 0;
    return send(res, 200, { ok: true });
  }
  if (path === "/__mock/state" && method === "GET") {
    return send(res, 200, { devices: db.devices.length, policies: db.policies, commands: db.commands, settings: db.settings });
  }

  if (!path.startsWith("/api/v1/")) return err(res, 404, "Not Found", "Not found");
  const p = path.slice("/api/v1".length);
  const body = method === "GET" ? undefined : await readBody(req);

  if (p === "/health") return send(res, 200, { status: "ok", database: "ok", redis: "ok", version: "mock" });

  // --- auth (no session needed)
  if (p === "/auth/login" && method === "POST") {
    if (body?.email !== ADMIN.email || body?.password !== db.password) return err(res, 401, "Unauthorized", "Invalid credentials");
    if (db.mfaEnabled) {
      const t = randomUUID();
      db.mfaTokens.set(t, Date.now() + 5 * 60_000);
      return send(res, 200, { mfaRequired: true, mfaToken: t });
    }
    issueSession(res, req);
    audit("auth.login", null, null);
    return send(res, 200, { mfaRequired: false, user: user() });
  }
  if (p === "/auth/mfa/verify" && method === "POST") {
    const exp = db.mfaTokens.get(body?.mfaToken);
    if (!exp || exp < Date.now()) return err(res, 401, "Unauthorized", "MFA token expired");
    if (body.code !== TOTP && body.code !== "RECOVERY-CODE-1") return err(res, 401, "Unauthorized", "Cod invalid");
    db.mfaTokens.delete(body.mfaToken);
    issueSession(res, req);
    return send(res, 200, { user: user() });
  }
  if (p === "/auth/refresh" && method === "POST") {
    const c = parseCookies(req);
    const s = c.custos_rt && db.sessions.get(c.custos_rt);
    if (!s) return err(res, 401, "Unauthorized", "Invalid refresh token");
    if (req.headers["x-csrf-token"] !== s.csrf) return err(res, 403, "Forbidden", "CSRF token mismatch");
    db.sessions.delete(c.custos_rt);
    // rotate, keep id
    const rt = randomBytes(24).toString("base64url");
    const at = randomBytes(24).toString("base64url");
    const csrf = randomBytes(16).toString("base64url");
    db.sessions.set(rt, { ...s, csrf, lastUsedAt: new Date().toISOString() });
    db.access.set(at, { sid: s.id, exp: Date.now() + AT_TTL });
    res.setHeader("Set-Cookie", [
      `custos_at=${at}; HttpOnly; Path=/; SameSite=Strict`,
      `custos_rt=${rt}; HttpOnly; Path=/api/v1/auth; SameSite=Strict`,
      `custos_csrf=${csrf}; Path=/; SameSite=Strict`,
    ]);
    return send(res, 200, { user: user() });
  }

  // --- everything else needs a session
  const session = sessionFor(req);
  if (!session) return err(res, 401, "Unauthorized", "Not authenticated");
  if (method !== "GET" && req.headers["x-csrf-token"] !== session.csrf) return err(res, 403, "Forbidden", "CSRF token mismatch");

  let m;
  if (p === "/auth/logout" && method === "POST") {
    for (const [k, v] of db.sessions) if (v.id === session.id) db.sessions.delete(k);
    clearCookies(res);
    return send(res, 204);
  }
  if (p === "/auth/me") return send(res, 200, user());
  if (p === "/auth/mfa/setup" && method === "POST")
    return send(res, 200, { secret: "JBSWY3DPEHPK3PXP", otpauthUrl: "otpauth://totp/Custos:admin@custos.test?secret=JBSWY3DPEHPK3PXP&issuer=Custos" });
  if (p === "/auth/mfa/enable" && method === "POST") {
    if (body?.code !== TOTP) return err(res, 400, "Bad Request", "Cod invalid");
    db.mfaEnabled = true;
    return send(res, 200, { mfaEnabled: true, recoveryCodes: Array.from({ length: 10 }, (_, i) => `RC${i}-ABCD-EFGH`) });
  }
  if (p === "/auth/mfa/disable" && method === "POST") {
    if (body?.password !== db.password || body?.code !== TOTP) return err(res, 400, "Bad Request", "Parolă sau cod invalid");
    db.mfaEnabled = false;
    return send(res, 200, { mfaEnabled: false });
  }
  if (p === "/auth/password" && method === "POST") {
    if (body?.currentPassword !== db.password) return err(res, 400, "Bad Request", "Parola curentă este greșită");
    if ((body?.newPassword ?? "").length < 12) return err(res, 400, "Bad Request", "Parola trebuie să aibă minim 12 caractere");
    db.password = body.newPassword;
    return send(res, 204);
  }
  if (p === "/auth/sessions") {
    return send(res, 200, [...db.sessions.values()].map((s) => ({ id: s.id, userAgent: s.userAgent, ip: s.ip,
      createdAt: s.createdAt, lastUsedAt: s.lastUsedAt, current: s.id === session.id })));
  }
  if ((m = p.match(/^\/auth\/sessions\/([^/]+)$/)) && method === "DELETE") {
    for (const [k, v] of db.sessions) if (v.id === m[1]) db.sessions.delete(k);
    return send(res, 204);
  }

  if (p === "/dashboard/summary") {
    const days = Array.from({ length: 14 }, (_, i) => {
      const d = new Date(Date.now() - (13 - i) * 86400_000).toISOString().slice(0, 10);
      return { date: d, count: db.activity.filter((a) => a.occurredAt.slice(0, 10) === d).length };
    });
    const byPlatform = { ANDROID: 0, IOS: 0, WINDOWS: 0 };
    db.devices.forEach((d) => byPlatform[d.platform]++);
    return send(res, 200, {
      devices: { total: db.devices.length, active: db.devices.filter((d) => d.status === "ACTIVE").length,
        online: db.devices.filter((d) => d.online).length, revoked: db.devices.filter((d) => d.status === "REVOKED").length },
      lastSyncAt: db.devices[0]?.lastSeenAt ?? null,
      unreadNotifications: db.notifications.filter((n) => !n.readAt).length,
      recentNotifications: db.notifications.slice(0, 5).map(withDevice),
      recentActivity: db.activity.slice(0, 10).map(({ deviceId, deviceName, ...a }) => ({ ...a, device: { id: deviceId, name: deviceName } })),
      eventsByDay: days, byPlatform,
      system: { database: "ok", redis: "unavailable", uptimeSec: 93784, version: "mock-0.0.0" },
    });
  }

  if (p === "/pairing-codes" && method === "POST") {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let code = "";
    for (let i = 0; i < 8; i++) code += chars[Math.floor(Math.random() * chars.length)];
    const pretty = `${code.slice(0, 4)}-${code.slice(4)}`;
    db.pairing.push(pretty);
    return send(res, 201, { code: pretty, expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
      enrollUrl: `custos://enroll?server=${encodeURIComponent("http://localhost:3000")}&code=${pretty}` });
  }

  if (p === "/devices") {
    let list = db.devices;
    const st = url.searchParams.get("status");
    const pl = url.searchParams.get("platform");
    if (st) list = list.filter((d) => d.status === st);
    if (pl) list = list.filter((d) => d.platform === pl);
    return send(res, 200, list);
  }
  if ((m = p.match(/^\/devices\/([^/]+)(\/.*)?$/))) {
    const id = m[1];
    const sub = m[2] ?? "";
    const d = db.devices.find((x) => x.id === id);
    if (!d) return err(res, 404, "Not Found", "Device not found");
    if (sub === "" && method === "GET") {
      const det = db.details[id] ?? { permissions: [], activeConsent: { policyVersion: "2026-11-01", acceptedBy: "Test",
        acceptedAt: d.createdAt, scopes: d.consentedScopes } };
      const last = db.locations.filter((l) => l.deviceId === id).at(-1) ?? null;
      return send(res, 200, { ...d, ...det, stats: { events24h: db.activity.filter((a) => a.deviceId === id).length, lastLocation: last } });
    }
    if (sub === "" && method === "PATCH") {
      if (body?.name !== undefined) d.name = body.name;
      if (body?.notes !== undefined) d.notes = body.notes;
      return send(res, 200, d);
    }
    if (sub === "" && method === "DELETE") {
      db.devices = db.devices.filter((x) => x.id !== id);
      db.activity = db.activity.filter((a) => a.deviceId !== id);
      audit("device.delete", "device", id, { purge: url.searchParams.get("purge") ?? "true" });
      return send(res, 204);
    }
    if (sub === "/revoke" && method === "POST") {
      d.status = "REVOKED";
      d.online = false;
      audit("device.revoke", "device", id);
      return send(res, 200, d);
    }
    if (sub === "/export") {
      res.writeHead(200, { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="export-${id}.json"` });
      return res.end(JSON.stringify({ device: d, activity: db.activity.filter((a) => a.deviceId === id) }));
    }
    if (sub === "/activity") {
      const type = url.searchParams.get("type");
      const list = db.activity.filter((a) => a.deviceId === id && (!type || a.type === type));
      return send(res, 200, page(list, url, 100));
    }
    if (sub === "/usage") {
      const usage = db.activity.filter((a) => a.deviceId === id && a.type === "APP_USAGE");
      const totalSec = usage.reduce((s, a) => s + a.data.durationSec, 0);
      const byDayMap = {};
      usage.forEach((a) => (byDayMap[a.occurredAt.slice(0, 10)] = (byDayMap[a.occurredAt.slice(0, 10)] ?? 0) + a.data.durationSec));
      return send(res, 200, { totalSec, byApp: totalSec ? [{ packageName: "com.android.chrome", appName: "Chrome", totalSec }] : [],
        byDay: Object.entries(byDayMap).sort().map(([date, t]) => ({ date, totalSec: t })) });
    }
    if (sub === "/locations") return send(res, 200, db.locations.filter((l) => l.deviceId === id));
    if (sub === "/applications") return send(res, 200, db.applications[id] ?? []);
    if (sub === "/screenshots") return send(res, 200, db.screenshots[id] ?? []);
    if (sub === "/commands" && method === "GET") return send(res, 200, db.commands[id] ?? []);
    if (sub === "/commands" && method === "POST") {
      if (d.status !== "ACTIVE") return err(res, 409, "Conflict", "Device revoked");
      if (body?.type === "CAPTURE_SCREENSHOT" && (d.platform !== "WINDOWS" || !d.consentedScopes.includes("SCREENSHOTS")))
        return err(res, 403, "ConsentRequired", "Screenshot not allowed");
    if (body?.type === "CAPTURE_SCREENSHOT" && !policyFor(id).screenshotOnDemand)
      return err(res, 400, "Bad Request", 'Enable "screenshotOnDemand" in the device policy first');
      const c = { id: randomUUID(), type: body.type, status: "PENDING", payload: body.payload ?? {}, createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 86400_000).toISOString() };
      (db.commands[id] ??= []).unshift(c);
      return send(res, 201, c);
    }
    if (sub === "/policy" && method === "GET") return send(res, 200, policyFor(id));
    if (sub === "/policy" && method === "PUT") {
      const cur = db.policies[id] ?? (policyFor(id), db.policies[id]);
      Object.assign(cur, body, { version: cur.version + 1 });
      (db.commands[id] ??= []).unshift({ id: randomUUID(), type: "REFRESH_POLICY", status: "PENDING", payload: {},
        createdAt: new Date().toISOString() });
      return send(res, 200, policyFor(id));
    }
  }
  if ((m = p.match(/^\/screenshots\/([^/]+)\/image$/))) {
    audit("screenshot.view", "screenshot", m[1]);
    res.writeHead(200, { "Content-Type": "image/png" });
    return res.end(PNG);
  }

  if (p === "/geofences" && method === "GET") return send(res, 200, db.geofences);
  if (p === "/geofences" && method === "POST") {
    if (!body?.name || body.radiusM < 25 || body.radiusM > 50000) return err(res, 400, "Bad Request", "Validation failed");
    const g = { id: randomUUID(), createdAt: new Date().toISOString(), ...body };
    db.geofences.push(g);
    return send(res, 201, g);
  }
  if ((m = p.match(/^\/geofences\/([^/]+)$/))) {
    const g = db.geofences.find((x) => x.id === m[1]);
    if (!g) return err(res, 404, "Not Found", "Geofence not found");
    if (method === "PATCH") {
      Object.assign(g, body);
      return send(res, 200, g);
    }
    if (method === "DELETE") {
      db.geofences = db.geofences.filter((x) => x.id !== g.id);
      return send(res, 204);
    }
  }

  if (p === "/notifications") {
    const unread = url.searchParams.get("unread") === "true";
    return send(res, 200, page(db.notifications.filter((n) => !unread || !n.readAt).map(withDevice), url));
  }
  if (p === "/notifications/read-all" && method === "POST") {
    db.notifications.forEach((n) => (n.readAt ??= new Date().toISOString()));
    return send(res, 204);
  }
  if ((m = p.match(/^\/notifications\/([^/]+)\/read$/)) && method === "POST") {
    const n = db.notifications.find((x) => x.id === m[1]);
    if (n) n.readAt = new Date().toISOString();
    return send(res, 204);
  }

  if (p === "/reports/usage") {
    if (url.searchParams.get("format") === "csv") {
      res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8" });
      return res.end("date,packageName,appName,totalSec\n2026-11-29,com.android.chrome,Chrome,600\n");
    }
    return send(res, 200, []);
  }
  if (p === "/audit-logs") {
    const action = url.searchParams.get("action");
    return send(res, 200, page(db.audit.filter((a) => !action || a.action.includes(action)), url));
  }
  if (p === "/settings" && method === "GET") return send(res, 200, db.settings);
  if (p === "/settings" && method === "PUT") {
    db.settings = { ...db.settings, ...body };
    return send(res, 200, db.settings);
  }

  return err(res, 404, "Not Found", `No mock route for ${method} ${p}`);
}

const server = createServer((req, res) => {
  handle(req, res).catch((e) => {
    console.error(e);
    err(res, 500, "Internal Server Error", "mock failure");
  });
});

const io = new IOServer(server, { path: "/api/socket.io", serveClient: false });
io.of("/admin").use((socket, next) => {
  const cookies = Object.fromEntries(
    (socket.handshake.headers.cookie ?? "").split(";").map((p) => p.trim().split("=")).filter((x) => x[0]),
  );
  const a = db.access.get(cookies.custos_at);
  if (!a || a.exp < Date.now()) return next(new Error("unauthorized"));
  next();
});

server.listen(PORT, () => console.log(`[MOCK BACKEND] listening on http://localhost:${PORT} (test fixture, not the real API)`));
