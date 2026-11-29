import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { authenticator } from 'otplib';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import request from 'supertest';
import { createApp } from '../src/app.factory';
import { createAdmin } from '../src/cli/create-admin';
import { JobsService } from '../src/jobs/jobs.service';
import { POLICY_VERSION } from '../src/device-api/policy-text';

const ADMIN = { email: 'admin@custos.test', password: 'correct horse battery staple' };
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea73581e40000000049454e44ae426082', 'hex');

let app: INestApplication;
let http: ReturnType<INestApplication['getHttpServer']>;
let prisma: PrismaClient;
let token: string; // admin bearer token
let n = 0;
const uid = () => `evt-${Date.now()}-${++n}-${Math.random().toString(36).slice(2)}`;
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

const api = () => request(http);
const admin = (t: string = token) => {
  if (!t) throw new Error('missing access token');
  return { Authorization: `Bearer ${t}` };
};
const dev = (t: string) => ({ Authorization: `Device ${t}` });

async function login(email = ADMIN.email, password = ADMIN.password) {
  const r = await api().post('/api/v1/auth/login').set('X-Client', 'api').send({ email, password });
  return r;
}

async function pairingCode(platform?: string) {
  const r = await api().post('/api/v1/pairing-codes').set(admin()).send({ label: 'test', platform });
  expect(r.status).toBe(201);
  return r.body.code as string;
}

async function enroll(platform: 'ANDROID' | 'IOS' | 'WINDOWS', scopes: string[], name = `${platform} device`) {
  const code = await pairingCode();
  const r = await api()
    .post('/api/v1/device/enroll')
    .send({
      pairingCode: code,
      platform,
      deviceName: name,
      model: 'Test model',
      osVersion: '1.0',
      agentVersion: '1.0.0',
      consent: { policyVersion: POLICY_VERSION, acceptedBy: 'Device User', acceptedAt: new Date().toISOString(), scopes },
    });
  expect(r.status).toBe(201);
  return r.body as { deviceId: string; deviceToken: string; policy: Record<string, unknown> };
}

beforeAll(async () => {
  prisma = new PrismaClient();
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} CASCADE`);
  await createAdmin(prisma, { email: ADMIN.email, name: 'Test Admin', password: ADMIN.password, organization: 'Test Org' });
  app = await createApp({ logger: false });
  await app.init();
  http = app.getHttpServer();
});

afterAll(async () => {
  await app?.close();
  await prisma?.$disconnect();
});

describe('health & docs', () => {
  it('reports database and redis status without auth', async () => {
    const r = await api().get('/api/v1/health');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'ok', database: 'ok' });
    expect(['ok', 'unavailable']).toContain(r.body.redis);
  });

  it('serves the OpenAPI document', async () => {
    const r = await api().get('/api/docs-json');
    expect(r.status).toBe(200);
    expect(r.body.paths['/api/v1/device/enroll']).toBeDefined();
  });

  it('sets security headers', async () => {
    const r = await api().get('/api/v1/health');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-powered-by']).toBeUndefined();
  });
});

describe('admin authentication', () => {
  it('rejects bad credentials with a generic message', async () => {
    const r1 = await login(ADMIN.email, 'wrong password!!');
    const r2 = await login('nobody@custos.test', 'wrong password!!');
    expect(r1.status).toBe(401);
    expect(r2.status).toBe(401);
    expect(r1.body.message).toBe(r2.body.message);
  });

  it('validates input and rejects unknown fields', async () => {
    const r = await api().post('/api/v1/auth/login').send({ email: 'not-an-email', password: 'x', isAdmin: true });
    expect(r.status).toBe(400);
    expect(r.body.details.join(' ')).toMatch(/email/);
    expect(r.body.details.join(' ')).toMatch(/isAdmin should not exist/);
  });

  it('logs in and returns bearer tokens for API clients', async () => {
    const r = await login();
    expect(r.status).toBe(200);
    expect(r.body.mfaRequired).toBe(false);
    expect(r.body.user).toMatchObject({ email: ADMIN.email, role: 'ADMIN' });
    expect(r.body.user.passwordHash).toBeUndefined();
    token = r.body.accessToken;
    const me = await api().get('/api/v1/auth/me').set(admin());
    expect(me.status).toBe(200);
    expect(me.body.email).toBe(ADMIN.email);
  });

  it('stores the password as argon2id, never plaintext', async () => {
    const u = await prisma.user.findUniqueOrThrow({ where: { email: ADMIN.email } });
    expect(u.passwordHash).toMatch(/^\$argon2id\$/);
    expect(u.passwordHash).not.toContain(ADMIN.password);
  });

  it('uses httpOnly cookies and enforces CSRF for browser sessions', async () => {
    const agent = request.agent(http);
    const r = await agent.post('/api/v1/auth/login').send(ADMIN);
    expect(r.status).toBe(200);
    expect(r.body.accessToken).toBeUndefined();
    const cookies = ([] as string[]).concat(r.headers['set-cookie'] as unknown as string[]);
    expect(cookies.find((c) => c.startsWith('custos_at='))).toMatch(/HttpOnly/);
    expect(cookies.find((c) => c.startsWith('custos_at='))).toMatch(/SameSite=Strict/);
    const csrf = cookies.find((c) => c.startsWith('custos_csrf='))!.split(';')[0].split('=')[1];
    expect(cookies.find((c) => c.startsWith('custos_csrf='))).not.toMatch(/HttpOnly/);

    expect((await agent.get('/api/v1/devices')).status).toBe(200);
    expect((await agent.post('/api/v1/pairing-codes').send({})).status).toBe(403);
    expect((await agent.post('/api/v1/pairing-codes').set('X-CSRF-Token', 'forged').send({})).status).toBe(403);
    expect((await agent.post('/api/v1/pairing-codes').set('X-CSRF-Token', csrf).send({})).status).toBe(201);
  });

  it('rotates refresh tokens and rejects a reused one', async () => {
    const r = await login();
    const rt = r.body.refreshToken;
    const r2 = await api().post('/api/v1/auth/refresh').set('X-Client', 'api').send({ refreshToken: rt });
    expect(r2.status).toBe(200);
    expect(r2.body.refreshToken).not.toBe(rt);
    const reuse = await api().post('/api/v1/auth/refresh').set('X-Client', 'api').send({ refreshToken: rt });
    expect(reuse.status).toBe(401);
  });

  it('revokes the session on logout immediately', async () => {
    const r = await login();
    const t = r.body.accessToken;
    expect((await api().get('/api/v1/auth/me').set(admin(t))).status).toBe(200);
    expect((await api().post('/api/v1/auth/logout').set(admin(t))).status).toBe(204);
    expect((await api().get('/api/v1/auth/me').set(admin(t))).status).toBe(401);
  });

  it('lists and revokes sessions', async () => {
    const other = (await login()).body.accessToken;
    const list = await api().get('/api/v1/auth/sessions').set(admin());
    expect(list.status).toBe(200);
    const mine = list.body.find((s: { current: boolean }) => s.current);
    expect(mine).toBeDefined();
    const target = list.body.find((s: { current: boolean }) => !s.current);
    expect((await api().delete(`/api/v1/auth/sessions/${target.id}`).set(admin())).status).toBe(204);
    const stillValid = await api().get('/api/v1/auth/me').set(admin(other));
    expect([200, 401]).toContain(stillValid.status); // depends on which session was revoked
  });

  it('locks the account after 5 failures', async () => {
    await createAdmin(prisma, { email: 'locktest@custos.test', name: 'L', password: 'another long password', reset: true }).catch(async () => {
      const org = await prisma.organization.findFirstOrThrow();
      const { AuthService } = await import('../src/auth/auth.service');
      await prisma.user.create({ data: { organizationId: org.id, email: 'locktest@custos.test', displayName: 'L', passwordHash: await AuthService.hashPassword('another long password'), role: 'VIEWER' } });
    });
    for (let i = 0; i < 5; i++) expect((await login('locktest@custos.test', 'bad password ' + i)).status).toBe(401);
    const r = await login('locktest@custos.test', 'another long password');
    expect(r.status).toBe(401);
    expect(r.body.message).toMatch(/locked/i);
    const audit = await prisma.auditLog.findFirst({ where: { action: 'auth.account_locked' } });
    expect(audit).not.toBeNull();
  });
});

describe('two-factor authentication', () => {
  let secret: string;
  let recovery: string[];

  it('sets up and enables TOTP, returning recovery codes', async () => {
    const s = await api().post('/api/v1/auth/mfa/setup').set(admin());
    expect(s.status).toBe(200);
    secret = s.body.secret;
    expect(s.body.otpauthUrl).toMatch(/^otpauth:\/\/totp\/Custos:/);
    expect((await api().post('/api/v1/auth/mfa/enable').set(admin()).send({ code: '000000' })).status).toBe(400);
    const e = await api().post('/api/v1/auth/mfa/enable').set(admin()).send({ code: authenticator.generate(secret) });
    expect(e.status).toBe(200);
    recovery = e.body.recoveryCodes;
    expect(recovery).toHaveLength(10);
    const u = await prisma.user.findUniqueOrThrow({ where: { email: ADMIN.email } });
    expect(u.mfaSecretEnc).toMatch(/^enc:v1:/);
  });

  it('requires a second factor at login', async () => {
    const r = await login();
    expect(r.body).toEqual({ mfaRequired: true, mfaToken: expect.any(String) });
    expect((await api().post('/api/v1/auth/mfa/verify').send({ mfaToken: r.body.mfaToken, code: '123456' })).status).toBe(401);
    const v = await api().post('/api/v1/auth/mfa/verify').set('X-Client', 'api').send({ mfaToken: r.body.mfaToken, code: authenticator.generate(secret) });
    expect(v.status).toBe(200);
    token = v.body.accessToken;
  });

  it('accepts each recovery code exactly once', async () => {
    const r1 = await login();
    const v1 = await api().post('/api/v1/auth/mfa/verify').set('X-Client', 'api').send({ mfaToken: r1.body.mfaToken, code: recovery[0] });
    expect(v1.status).toBe(200);
    const r2 = await login();
    const v2 = await api().post('/api/v1/auth/mfa/verify').send({ mfaToken: r2.body.mfaToken, code: recovery[0] });
    expect(v2.status).toBe(401);
  });

  it('disables 2FA only with password + code', async () => {
    expect((await api().post('/api/v1/auth/mfa/disable').set(admin()).send({ password: 'wrong', code: authenticator.generate(secret) })).status).toBe(401);
    const d = await api().post('/api/v1/auth/mfa/disable').set(admin()).send({ password: ADMIN.password, code: authenticator.generate(secret) });
    expect(d.status).toBe(200);
    expect((await login()).body.mfaRequired).toBe(false);
  });
});

describe('pairing & enrolment', () => {
  it('enrols a device with consent and never stores the raw token', async () => {
    const d = await enroll('ANDROID', ['DEVICE_INFO', 'APP_USAGE', 'LOCATION']);
    expect(d.deviceToken.length).toBeGreaterThan(40);
    expect(d.policy).toMatchObject({ version: 1, consentedScopes: ['DEVICE_INFO', 'APP_USAGE', 'LOCATION'], geofences: [] });
    const row = await prisma.device.findUniqueOrThrow({ where: { id: d.deviceId } });
    expect(row.tokenHash).toHaveLength(64);
    expect(row.tokenHash).not.toBe(d.deviceToken);
    const consent = await prisma.consentRecord.findFirstOrThrow({ where: { deviceId: d.deviceId } });
    expect(consent).toMatchObject({ acceptedBy: 'Device User', policyVersion: POLICY_VERSION });
    expect(await prisma.notification.count({ where: { deviceId: d.deviceId, type: 'DEVICE_ENROLLED' } })).toBe(1);
  });

  it('accepts codes in any case/format but only once', async () => {
    const code = await pairingCode();
    const body = (c: string) => ({ pairingCode: c, platform: 'ANDROID', deviceName: 'x', consent: { policyVersion: POLICY_VERSION, acceptedBy: 'U', scopes: ['DEVICE_INFO'] } });
    expect((await api().post('/api/v1/device/enroll').send(body(code.toLowerCase().replace('-', ' ')))).status).toBe(201);
    expect((await api().post('/api/v1/device/enroll').send(body(code))).status).toBe(409);
    expect((await api().post('/api/v1/device/enroll').send(body('ZZZZ-ZZZZ'))).status).toBe(404);
  });

  it('rejects expired codes, wrong platform, outdated notices and invalid scopes', async () => {
    const base = { platform: 'IOS', deviceName: 'x', consent: { policyVersion: POLICY_VERSION, acceptedBy: 'U', scopes: ['DEVICE_INFO'] } };
    const expired = await pairingCode();
    await prisma.pairingCode.updateMany({ where: { usedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await api().post('/api/v1/device/enroll').send({ ...base, pairingCode: expired })).status).toBe(409);

    const winOnly = await pairingCode('WINDOWS');
    expect((await api().post('/api/v1/device/enroll').send({ ...base, pairingCode: winOnly })).status).toBe(409);

    const c1 = await pairingCode();
    const old = await api().post('/api/v1/device/enroll').send({ ...base, pairingCode: c1, consent: { ...base.consent, policyVersion: '2000-01-01' } });
    expect(old.status).toBe(409);
    expect(old.body.error).toBe('PolicyVersionMismatch');

    const noInfo = await api().post('/api/v1/device/enroll').send({ ...base, pairingCode: c1, consent: { ...base.consent, scopes: ['LOCATION'] } });
    expect(noInfo.status).toBe(400);

    const iosShots = await api().post('/api/v1/device/enroll').send({ ...base, pairingCode: c1, consent: { ...base.consent, scopes: ['DEVICE_INFO', 'SCREENSHOTS'] } });
    expect(iosShots.status).toBe(400);
    expect(iosShots.body.details).toEqual(['SCREENSHOTS']);
  });

  it('serves the transparency notice', async () => {
    const r = await api().get('/api/v1/device/policy-text?lang=en');
    expect(r.status).toBe(200);
    expect(r.body.policyVersion).toBe(POLICY_VERSION);
    expect(r.body.scopes.length).toBe(12);
  });
});

describe('device data ingestion', () => {
  let d: { deviceId: string; deviceToken: string };
  let homeId: string;

  beforeAll(async () => {
    d = await enroll('ANDROID', ['DEVICE_INFO', 'APP_USAGE', 'LOCATION', 'PARENTAL_CONTROLS'], 'Pixel Ana');
  });

  it('requires a valid device token', async () => {
    expect((await api().post('/api/v1/device/heartbeat').send({})).status).toBe(401);
    expect((await api().post('/api/v1/device/heartbeat').set(dev('bogus')).send({})).status).toBe(401);
    expect((await api().get('/api/v1/devices').set(dev(d.deviceToken))).status).toBe(401);
  });

  it('records heartbeats and raises a notification when a permission is revoked', async () => {
    const hb = (state: string) =>
      api()
        .post('/api/v1/device/heartbeat')
        .set(dev(d.deviceToken))
        .send({ agentVersion: '1.0.1', battery: { level: 0.8, charging: true }, network: 'WIFI', permissions: [{ name: 'ACCESS_FINE_LOCATION', state }] });
    const r = await hb('GRANTED');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ pendingCommands: 0, policyVersion: 1, heartbeatIntervalSec: 300 });
    await hb('GRANTED');
    expect(await prisma.notification.count({ where: { deviceId: d.deviceId, type: 'PERMISSION_CHANGED' } })).toBe(0);
    await hb('DENIED');
    const n = await prisma.notification.findFirstOrThrow({ where: { deviceId: d.deviceId, type: 'PERMISSION_CHANGED' } });
    expect(n.severity).toBe('WARNING');
    expect(n.body).toContain('GRANTED → DENIED');
    const view = await api().get(`/api/v1/devices/${d.deviceId}`).set(admin());
    expect(view.body).toMatchObject({ online: true, agentVersion: '1.0.1', battery: { level: 0.8, charging: true } });
    expect(view.body.permissions).toEqual([expect.objectContaining({ name: 'ACCESS_FINE_LOCATION', state: 'DENIED' })]);
  });

  it('ingests events idempotently', async () => {
    const id = uid();
    const events = [
      { clientEventId: id, type: 'APP_USAGE', occurredAt: ago(60), endedAt: ago(35), data: { packageName: 'com.android.chrome', appName: 'Chrome', durationSec: 1500 } },
      { clientEventId: uid(), type: 'APP_USAGE', occurredAt: ago(30), data: { packageName: 'com.whatsapp', appName: 'WhatsApp', durationSec: 600 } },
    ];
    const r1 = await api().post('/api/v1/device/events').set(dev(d.deviceToken)).send({ events });
    expect(r1.status).toBe(202);
    expect(r1.body).toEqual({ accepted: 2, duplicates: 0 });
    const r2 = await api().post('/api/v1/device/events').set(dev(d.deviceToken)).send({ events: [events[0], events[0]] });
    expect(r2.body).toEqual({ accepted: 0, duplicates: 2 });
  });

  it('rejects event types without consent (403 ConsentRequired)', async () => {
    const r = await api()
      .post('/api/v1/device/events')
      .set(dev(d.deviceToken))
      .send({ events: [{ clientEventId: uid(), type: 'USB', occurredAt: ago(1), data: { kind: 'CONNECTED', deviceName: 'stick' } }] });
    expect(r.status).toBe(403);
    expect(r.body.error).toBe('ConsentRequired');
    expect(r.body.details).toEqual([{ type: 'USB', requiredScope: 'USB' }]);
  });

  it('rejects malformed event data, extra fields and implausible timestamps', async () => {
    const bad = await api()
      .post('/api/v1/device/events')
      .set(dev(d.deviceToken))
      .send({ events: [{ clientEventId: uid(), type: 'APP_USAGE', occurredAt: ago(1), data: { packageName: 'x', durationSec: 5, keystrokes: 'abc' } }] });
    expect(bad.status).toBe(400);
    expect(bad.body.details[0]).toMatch(/keystrokes is not allowed/);
    const future = await api()
      .post('/api/v1/device/events')
      .set(dev(d.deviceToken))
      .send({ events: [{ clientEventId: uid(), type: 'BATTERY', occurredAt: new Date(Date.now() + 3600_000).toISOString(), data: { level: 0.5, charging: false } }] });
    expect(future.status).toBe(400);
    const tooMany = await api()
      .post('/api/v1/device/events')
      .set(dev(d.deviceToken))
      .send({ events: Array.from({ length: 501 }, () => ({ clientEventId: uid(), type: 'BATTERY', occurredAt: ago(1), data: { level: 0.5, charging: false } })) });
    expect(tooMany.status).toBe(400);
  });

  it('raises BATTERY_LOW at most once per window', async () => {
    const send = () =>
      api()
        .post('/api/v1/device/events')
        .set(dev(d.deviceToken))
        .send({ events: [{ clientEventId: uid(), type: 'BATTERY', occurredAt: ago(1), data: { level: 0.09, charging: false } }] });
    await send();
    await send();
    expect(await prisma.notification.count({ where: { deviceId: d.deviceId, type: 'BATTERY_LOW' } })).toBe(1);
  });

  it('raises a notification for policy violations reported by the agent', async () => {
    await api()
      .post('/api/v1/device/events')
      .set(dev(d.deviceToken))
      .send({ events: [{ clientEventId: uid(), type: 'POLICY_VIOLATION', occurredAt: ago(1), data: { rule: 'LIMIT_REACHED', packageName: 'com.game' } }] });
    const n = await prisma.notification.findFirstOrThrow({ where: { deviceId: d.deviceId, type: 'POLICY_VIOLATION' } });
    expect(n.title).toMatch(/Limită de timp/);
  });

  it('assigns a geofence and evaluates enter/exit on the server', async () => {
    const g = await api().post('/api/v1/geofences').set(admin()).send({ name: 'Acasă', latitude: 44.4268, longitude: 26.1025, radiusM: 200, deviceIds: [d.deviceId] });
    expect(g.status).toBe(201);
    homeId = g.body.id;
    const policy = await api().get('/api/v1/device/policy').set(dev(d.deviceToken));
    expect(policy.body.geofences).toEqual([{ id: homeId, name: 'Acasă', latitude: 44.4268, longitude: 26.1025, radiusM: 200 }]);
    expect(policy.body.version).toBeGreaterThan(1);

    const r = await api()
      .post('/api/v1/device/locations')
      .set(dev(d.deviceToken))
      .send({
        locations: [
          { clientEventId: uid(), latitude: 44.4268, longitude: 26.1025, accuracyM: 10, recordedAt: ago(20), source: 'GPS' },
          { clientEventId: uid(), latitude: 44.4269, longitude: 26.1027, accuracyM: 10, recordedAt: ago(15), source: 'GPS' },
          { clientEventId: uid(), latitude: 44.45, longitude: 26.13, accuracyM: 15, recordedAt: ago(10), source: 'FUSED' },
        ],
      });
    expect(r.status).toBe(202);
    expect(r.body.accepted).toBe(3);
    expect(r.body.geofenceTransitions).toEqual([
      { geofenceId: homeId, transition: 'ENTER' },
      { geofenceId: homeId, transition: 'EXIT' },
    ]);
    expect(await prisma.notification.count({ where: { deviceId: d.deviceId, type: { in: ['GEOFENCE_ENTER', 'GEOFENCE_EXIT'] } } })).toBe(2);
    const state = await prisma.geofenceState.findFirstOrThrow({ where: { deviceId: d.deviceId } });
    expect(state.inside).toBe(false);
  });

  it('encrypts coordinates at rest and decrypts them for the admin', async () => {
    const raw = await prisma.location.findFirstOrThrow({ where: { deviceId: d.deviceId } });
    expect(raw.latitudeEnc).toMatch(/^enc:v1:/);
    expect(raw.latitudeEnc).not.toContain('44.42');
    const r = await api().get(`/api/v1/devices/${d.deviceId}/locations`).set(admin());
    expect(r.status).toBe(200);
    expect(r.body).toHaveLength(3);
    expect(r.body[0]).toMatchObject({ latitude: 44.4268, longitude: 26.1025, source: 'GPS' });
    expect(Date.parse(r.body[0].recordedAt)).toBeLessThan(Date.parse(r.body[2].recordedAt));
  });

  it('reports usage and exports CSV with formula injection neutralised', async () => {
    await api()
      .post('/api/v1/device/events')
      .set(dev(d.deviceToken))
      .send({ events: [{ clientEventId: uid(), type: 'APP_USAGE', occurredAt: ago(5), data: { packageName: 'evil.app', appName: '=HYPERLINK("http://x")', durationSec: 60 } }] });
    const u = await api().get(`/api/v1/devices/${d.deviceId}/usage`).set(admin());
    expect(u.status).toBe(200);
    expect(u.body.totalSec).toBe(2160);
    expect(u.body.byApp[0]).toMatchObject({ packageName: 'com.android.chrome', totalSec: 1500 });
    const csv = await api().get(`/api/v1/reports/usage?deviceId=${d.deviceId}&format=csv`).set(admin());
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text).toContain('com.android.chrome');
    expect(csv.text).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(await prisma.report.count()).toBeGreaterThan(0);
  });

  it('lists activity with cursor pagination and type filter', async () => {
    const p1 = await api().get(`/api/v1/devices/${d.deviceId}/activity?limit=2`).set(admin());
    expect(p1.status).toBe(200);
    expect(p1.body.items).toHaveLength(2);
    expect(p1.body.nextCursor).toBeTruthy();
    const p2 = await api().get(`/api/v1/devices/${d.deviceId}/activity?limit=2&cursor=${p1.body.nextCursor}`).set(admin());
    expect(p2.body.items[0].id).not.toBe(p1.body.items[1].id);
    const geo = await api().get(`/api/v1/devices/${d.deviceId}/activity?type=GEOFENCE`).set(admin());
    expect(geo.body.items.map((i: { data: { transition: string } }) => i.data.transition).sort()).toEqual(['ENTER', 'EXIT']);
    expect((await api().get(`/api/v1/devices/${d.deviceId}/activity?type=${encodeURIComponent("' OR 1=1 --")}`).set(admin())).status).toBe(400);
  });

  it('updates consent from the device and stops collection of withdrawn scopes', async () => {
    const inv = await api().put('/api/v1/device/applications').set(dev(d.deviceToken)).send({ applications: [] });
    expect(inv.status).toBe(403);
    const c = await api()
      .put('/api/v1/device/consent')
      .set(dev(d.deviceToken))
      .send({ policyVersion: POLICY_VERSION, acceptedBy: 'Device User', scopes: ['DEVICE_INFO', 'APP_USAGE', 'APP_INVENTORY', 'PARENTAL_CONTROLS'] });
    expect(c.status).toBe(200);
    const apps = await api()
      .put('/api/v1/device/applications')
      .set(dev(d.deviceToken))
      .send({ applications: [{ packageName: 'com.android.chrome', appName: 'Chrome', version: '131' }, { packageName: 'com.whatsapp', appName: 'WhatsApp' }] });
    expect(apps.body).toEqual({ count: 2, added: 0, removed: 0 });
    const apps2 = await api().put('/api/v1/device/applications').set(dev(d.deviceToken)).send({ applications: [{ packageName: 'com.android.chrome', appName: 'Chrome', version: '132' }, { packageName: 'org.new' }] });
    expect(apps2.body).toEqual({ count: 2, added: 1, removed: 1 });
    expect(await prisma.deviceActivity.count({ where: { deviceId: d.deviceId, type: { in: ['APP_INSTALLED', 'APP_REMOVED'] } } })).toBe(2);

    const loc = await api().post('/api/v1/device/locations').set(dev(d.deviceToken)).send({ locations: [{ clientEventId: uid(), latitude: 1, longitude: 1, recordedAt: ago(1), source: 'GPS' }] });
    expect(loc.status).toBe(403);
    expect(await prisma.notification.count({ where: { deviceId: d.deviceId, type: 'CONSENT_WITHDRAWN' } })).toBe(1);
    expect(await prisma.consentRecord.count({ where: { deviceId: d.deviceId } })).toBe(2);
    const policy = await api().get('/api/v1/device/policy').set(dev(d.deviceToken));
    expect(policy.body.geofences).toEqual([]); // no location consent → no geofences delivered
  });

  it('delivers commands, tracks results and validates command preconditions', async () => {
    const locate = await api().post(`/api/v1/devices/${d.deviceId}/commands`).set(admin()).send({ type: 'LOCATE_NOW' });
    expect(locate.status).toBe(400); // location consent withdrawn above
    const shot = await api().post(`/api/v1/devices/${d.deviceId}/commands`).set(admin()).send({ type: 'CAPTURE_SCREENSHOT' });
    expect(shot.status).toBe(400);
    const badMsg = await api().post(`/api/v1/devices/${d.deviceId}/commands`).set(admin()).send({ type: 'SHOW_MESSAGE', payload: { title: '' } });
    expect(badMsg.status).toBe(400);
    const msg = await api().post(`/api/v1/devices/${d.deviceId}/commands`).set(admin()).send({ type: 'SHOW_MESSAGE', payload: { title: 'Cina', body: 'E gata cina!', extra: 'dropped' } });
    expect(msg.status).toBe(201);
    expect(msg.body.payload).toEqual({ title: 'Cina', body: 'E gata cina!' });
    expect(msg.body.push).toBe('skipped');

    const hb = await api().post('/api/v1/device/heartbeat').set(dev(d.deviceToken)).send({});
    expect(hb.body.pendingCommands).toBe(1);
    const pulled = await api().get('/api/v1/device/commands').set(dev(d.deviceToken));
    expect(pulled.body.commands).toHaveLength(1);
    expect((await api().get('/api/v1/device/commands').set(dev(d.deviceToken))).body.commands).toHaveLength(0);
    const cmdId = pulled.body.commands[0].id;
    expect((await api().post(`/api/v1/device/commands/${cmdId}/result`).set(dev(d.deviceToken)).send({ status: 'SUCCEEDED', message: 'shown' })).status).toBe(200);
    expect((await api().post(`/api/v1/device/commands/${cmdId}/result`).set(dev(d.deviceToken)).send({ status: 'SUCCEEDED' })).status).toBe(404);
    const list = await api().get(`/api/v1/devices/${d.deviceId}/commands`).set(admin());
    expect(list.body[0]).toMatchObject({ id: cmdId, status: 'SUCCEEDED', resultMessage: 'shown' });
  });

  it('updates the policy, bumps its version and enqueues a refresh', async () => {
    const before = (await api().get('/api/v1/device/policy').set(dev(d.deviceToken))).body.version;
    const p = await api()
      .put(`/api/v1/devices/${d.deviceId}/policy`)
      .set(admin())
      .send({ appLimits: [{ packageName: 'com.game', dailyMinutes: 60 }], blockedApps: ['com.casino', 'com.casino'], downtime: { enabled: true, start: '22:00', end: '07:00', timezone: 'Europe/Bucharest' } });
    expect(p.status).toBe(200);
    expect(p.body.blockedApps).toEqual(['com.casino']);
    const pol = (await api().get('/api/v1/device/policy').set(dev(d.deviceToken))).body;
    expect(pol.version).toBe(before + 1);
    expect(pol.appLimits).toEqual([{ packageName: 'com.game', dailyMinutes: 60 }]);
    expect(pol.downtime).toMatchObject({ start: '22:00', end: '07:00' });
    const cmds = await api().get('/api/v1/device/commands').set(dev(d.deviceToken));
    expect(cmds.body.commands.map((c: { type: string }) => c.type)).toEqual(['REFRESH_POLICY']);
    const bad = await api().put(`/api/v1/devices/${d.deviceId}/policy`).set(admin()).send({ downtime: { enabled: true, start: '25:00', end: '07:00', timezone: 'UTC' } });
    expect(bad.status).toBe(400);
  });

  it('exports all data for the device (GDPR access)', async () => {
    const r = await api().get(`/api/v1/devices/${d.deviceId}/export`).set(admin());
    expect(r.status).toBe(200);
    expect(r.headers['content-disposition']).toMatch(/attachment/);
    expect(r.body.locations[0].latitude).toBe(44.4268);
    expect(r.body.activities.length).toBeGreaterThan(5);
    expect(r.body.device.id).toBe(d.deviceId);
  });
});

describe('windows agent: screenshots', () => {
  let w: { deviceId: string; deviceToken: string };

  beforeAll(async () => {
    w = await enroll('WINDOWS', ['DEVICE_INFO', 'APP_USAGE', 'SESSIONS', 'USB', 'FILES', 'SCREENSHOTS'], 'Laptop birou');
  });

  it('accepts Windows-only event types', async () => {
    const r = await api()
      .post('/api/v1/device/events')
      .set(dev(w.deviceToken))
      .send({
        events: [
          { clientEventId: uid(), type: 'SESSION', occurredAt: ago(30), data: { kind: 'LOGON', userName: 'ana' } },
          { clientEventId: uid(), type: 'USB', occurredAt: ago(20), data: { kind: 'CONNECTED', deviceName: 'SanDisk Ultra', vendorId: '0781', productId: '5581' } },
          { clientEventId: uid(), type: 'FILE', occurredAt: ago(10), data: { kind: 'CREATED', path: 'C:\\Users\\ana\\Documents\\tema.docx', watchedRoot: 'C:\\Users\\ana\\Documents' } },
        ],
      });
    expect(r.status).toBe(202);
    const raw = await prisma.deviceActivity.findFirstOrThrow({ where: { deviceId: w.deviceId, type: 'FILE' } });
    expect((raw.data as { path: string }).path).toMatch(/^enc:v1:/);
    const listed = await api().get(`/api/v1/devices/${w.deviceId}/activity?type=FILE`).set(admin());
    expect(listed.body.items[0].data.path).toBe('C:\\Users\\ana\\Documents\\tema.docx');
  });

  it('requires screenshotOnDemand in the policy before a capture command', async () => {
    expect((await api().post(`/api/v1/devices/${w.deviceId}/commands`).set(admin()).send({ type: 'CAPTURE_SCREENSHOT' })).status).toBe(400);
    await api().put(`/api/v1/devices/${w.deviceId}/policy`).set(admin()).send({ screenshotOnDemand: true, watchedFolders: ['C:\\Users\\ana\\Documents'] });
    const pol = (await api().get('/api/v1/device/policy').set(dev(w.deviceToken))).body;
    expect(pol).toMatchObject({ screenshotOnDemand: true, watchedFolders: ['C:\\Users\\ana\\Documents'] });
  });

  it('stores uploaded screenshots encrypted and serves them back intact', async () => {
    const cmd = await api().post(`/api/v1/devices/${w.deviceId}/commands`).set(admin()).send({ type: 'CAPTURE_SCREENSHOT' });
    expect(cmd.status).toBe(201);
    const bogus = await api().post('/api/v1/device/screenshots').set(dev(w.deviceToken)).field('capturedAt', ago(0)).attach('file', Buffer.from('<script>alert(1)</script>'), 'x.png');
    expect(bogus.status).toBe(415);
    const up = await api().post('/api/v1/device/screenshots').set(dev(w.deviceToken)).field('capturedAt', ago(0)).field('commandId', cmd.body.id).attach('file', PNG, 'screen.png');
    expect(up.status).toBe(201);

    const dir = join(process.env.STORAGE_DIR!, 'screenshots', w.deviceId);
    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    const onDisk = readFileSync(join(dir, files[0]));
    expect(onDisk.subarray(0, 8).equals(PNG.subarray(0, 8))).toBe(false);
    expect((statSync(join(dir, files[0])).mode & 0o777).toString(8)).toBe('600');

    const img = await api().get(`/api/v1/screenshots/${up.body.id}/image`).set(admin()).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect((img.body as Buffer).equals(PNG)).toBe(true);
    expect(await prisma.auditLog.count({ where: { action: 'screenshot.viewed' } })).toBe(1);
  });

  it('refuses screenshots from mobile devices', async () => {
    const a = await enroll('ANDROID', ['DEVICE_INFO']);
    const r = await api().post('/api/v1/device/screenshots').set(dev(a.deviceToken)).field('capturedAt', ago(0)).attach('file', PNG, 's.png');
    expect(r.status).toBe(403);
  });

  it('purges every row and file on delete, and the agent gets 410', async () => {
    const r = await api().delete(`/api/v1/devices/${w.deviceId}`).set(admin());
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ deleted: true, purged: { screenshots: 1 } });
    expect(await prisma.deviceActivity.count({ where: { deviceId: w.deviceId } })).toBe(0);
    expect(await prisma.screenshot.count({ where: { deviceId: w.deviceId } })).toBe(0);
    expect(() => readdirSync(join(process.env.STORAGE_DIR!, 'screenshots', w.deviceId))).toThrow();
    expect((await api().post('/api/v1/device/heartbeat').set(dev(w.deviceToken)).send({})).status).toBe(410);
    expect((await prisma.auditLog.findFirstOrThrow({ where: { action: 'device.deleted', targetId: w.deviceId } })).metadata).toMatchObject({ purged: { screenshots: 1 } });
  });
});

describe('revocation & self-unenrolment', () => {
  it('returns 410 after admin revocation but keeps data', async () => {
    const d = await enroll('IOS', ['DEVICE_INFO', 'LOCATION']);
    await api().post('/api/v1/device/locations').set(dev(d.deviceToken)).send({ locations: [{ clientEventId: uid(), latitude: 45, longitude: 25, recordedAt: ago(1), source: 'GPS' }] });
    expect((await api().post(`/api/v1/devices/${d.deviceId}/revoke`).set(admin())).status).toBe(200);
    expect((await api().post('/api/v1/device/heartbeat').set(dev(d.deviceToken)).send({})).status).toBe(410);
    expect(await prisma.location.count({ where: { deviceId: d.deviceId } })).toBe(1);
    expect((await api().post(`/api/v1/devices/${d.deviceId}/commands`).set(admin()).send({ type: 'SYNC_NOW' })).status).toBe(400);
  });

  it('lets the device user disconnect at any time', async () => {
    const d = await enroll('ANDROID', ['DEVICE_INFO']);
    expect((await api().delete('/api/v1/device').set(dev(d.deviceToken))).status).toBe(204);
    expect((await api().get('/api/v1/device/policy').set(dev(d.deviceToken))).status).toBe(410);
    const view = await api().get(`/api/v1/devices/${d.deviceId}`).set(admin());
    expect(view.body.status).toBe('REVOKED');
    expect(await prisma.auditLog.count({ where: { action: 'device.self_unenrolled', targetId: d.deviceId } })).toBe(1);
  });

  it('rejects APNS push tokens from non-iOS devices', async () => {
    const d = await enroll('ANDROID', ['DEVICE_INFO']);
    expect((await api().post('/api/v1/device/push-token').set(dev(d.deviceToken)).send({ provider: 'APNS', token: 'abcdefghijkl' })).status).toBe(400);
    expect((await api().post('/api/v1/device/push-token').set(dev(d.deviceToken)).send({ provider: 'FCM', token: 'abcdefghijkl' })).status).toBe(200);
    const row = await prisma.device.findUniqueOrThrow({ where: { id: d.deviceId } });
    expect(row.pushTokenEnc).toMatch(/^enc:v1:/);
  });
});

describe('dashboard, notifications, audit & settings', () => {
  it('summarises the platform', async () => {
    const r = await api().get('/api/v1/dashboard/summary').set(admin());
    expect(r.status).toBe(200);
    expect(r.body.devices.total).toBeGreaterThan(3);
    expect(r.body.devices.revoked).toBeGreaterThanOrEqual(2);
    expect(r.body.eventsByDay).toHaveLength(14);
    expect(r.body.recentNotifications.length).toBeGreaterThan(0);
    expect(r.body.system.database).toBe('ok');
    expect(r.body.byPlatform.ANDROID).toBeGreaterThan(0);
  });

  it('lists and marks notifications as read', async () => {
    const unread = await api().get('/api/v1/notifications?unread=true&limit=3').set(admin());
    expect(unread.body.items).toHaveLength(3);
    expect(unread.body.nextCursor).toBeTruthy();
    await api().post(`/api/v1/notifications/${unread.body.items[0].id}/read`).set(admin());
    const all = await api().post('/api/v1/notifications/read-all').set(admin());
    expect(all.body.updated).toBeGreaterThan(0);
    expect((await api().get('/api/v1/notifications?unread=true').set(admin())).body.items).toHaveLength(0);
  });

  it('keeps an append-only audit trail', async () => {
    const r = await api().get('/api/v1/audit-logs?action=device.').set(admin());
    expect(r.status).toBe(200);
    const actions = new Set(r.body.items.map((i: { action: string }) => i.action));
    for (const a of ['device.enrolled', 'device.revoked', 'device.deleted', 'device.exported']) expect(actions).toContain(a);
    const row = await prisma.auditLog.findFirstOrThrow();
    await expect(prisma.auditLog.update({ where: { id: row.id }, data: { action: 'tampered' } })).rejects.toThrow(/append-only/);
  });

  it('validates and saves settings', async () => {
    expect((await api().put('/api/v1/settings').set(admin()).send({ retentionDays: { auditLogs: 5 } })).status).toBe(400);
    expect((await api().put('/api/v1/settings').set(admin()).send({ timezone: 'Mars/Olympus' })).status).toBe(400);
    const r = await api().put('/api/v1/settings').set(admin()).send({ retentionDays: { locations: 7 }, offlineAlertMinutes: 30, timezone: 'Europe/Bucharest' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ retentionDays: { locations: 7 }, offlineAlertMinutes: 30, timezone: 'Europe/Bucharest' });
  });

  it('enforces retention and detects offline devices', async () => {
    const d = await enroll('ANDROID', ['DEVICE_INFO', 'LOCATION'], 'Old phone');
    await api().post('/api/v1/device/locations').set(dev(d.deviceToken)).send({ locations: [{ clientEventId: uid(), latitude: 1, longitude: 1, recordedAt: ago(1), source: 'GPS' }] });
    await prisma.location.updateMany({ where: { deviceId: d.deviceId }, data: { recordedAt: new Date(Date.now() - 8 * 86400000) } });
    await prisma.device.update({ where: { id: d.deviceId }, data: { lastSeenAt: new Date(Date.now() - 2 * 3600_000) } });
    const jobs = app.get(JobsService);
    const t = await jobs.enforceRetention();
    expect(t.locations).toBeGreaterThanOrEqual(1);
    expect(await prisma.location.count({ where: { deviceId: d.deviceId } })).toBe(0);
    const o1 = await jobs.detectOffline();
    const o2 = await jobs.detectOffline();
    expect(o1.raised).toBeGreaterThanOrEqual(1);
    expect(o2.raised).toBe(0);
    expect(await prisma.notification.count({ where: { deviceId: d.deviceId, type: 'DEVICE_OFFLINE' } })).toBe(1);
    await api().post('/api/v1/device/heartbeat').set(dev(d.deviceToken)).send({});
    expect((await prisma.device.findUniqueOrThrow({ where: { id: d.deviceId } })).offlineNotifiedAt).toBeNull();
  });

  it('keeps the read-only role read-only', async () => {
    const org = await prisma.organization.findFirstOrThrow();
    const { AuthService } = await import('../src/auth/auth.service');
    await prisma.user.create({ data: { organizationId: org.id, email: 'viewer@custos.test', displayName: 'V', passwordHash: await AuthService.hashPassword('viewer password 123'), role: 'VIEWER' } });
    const t = (await login('viewer@custos.test', 'viewer password 123')).body.accessToken;
    expect(typeof t).toBe('string');
    expect((await api().get('/api/v1/devices').set(admin(t))).status).toBe(200);
    expect((await api().post('/api/v1/pairing-codes').set(admin(t)).send({})).status).toBe(403);
  });

  it('refuses a second administrator from the CLI', async () => {
    await expect(createAdmin(prisma, { email: 'second@custos.test', name: 'X', password: 'a very long password' })).rejects.toThrow(/single-admin/);
  });
});
