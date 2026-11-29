import { generateKeyPairSync, createPublicKey, verify } from 'crypto';
import { computeUsage, dayKey, isOnline } from '../devices/devices.service';
import { evaluateGeofences, haversineMeters } from '../geofences/geo';
import { buildApnsJwt, buildGoogleAssertion } from '../push/push.service';
import { validateEventData } from './event-schema';
import { policyText, POLICY_VERSION } from './policy-text';

describe('validateEventData', () => {
  it('accepts well-formed events of every documented shape', () => {
    expect(validateEventData('APP_USAGE', { packageName: 'com.android.chrome', appName: 'Chrome', durationSec: 1500 })).toEqual([]);
    expect(validateEventData('USB', { kind: 'CONNECTED', deviceName: 'SanDisk', vendorId: '0781' })).toEqual([]);
    expect(validateEventData('FILE', { kind: 'RENAMED', path: 'C:\\a\\b.txt', oldPath: 'C:\\a\\a.txt', watchedRoot: 'C:\\a' })).toEqual([]);
    expect(validateEventData('NETWORK', { protocol: 'TCP', remoteAddress: '1.1.1.1', remotePort: 443 })).toEqual([]);
    expect(validateEventData('BATTERY', { level: 0.1, charging: false })).toEqual([]);
  });

  it('rejects unknown fields so agents cannot smuggle content', () => {
    expect(validateEventData('APP_USAGE', { packageName: 'x', durationSec: 1, screenText: 'secret' })).toContain('data.screenText is not allowed for APP_USAGE');
  });

  it('rejects missing, mistyped and out-of-range values', () => {
    expect(validateEventData('APP_USAGE', { packageName: 'x' })).toContain('data.durationSec is required');
    expect(validateEventData('APP_USAGE', { packageName: 'x', durationSec: -5 })).toContain('data.durationSec must be a non-negative integer');
    expect(validateEventData('BATTERY', { level: 1.5, charging: false })).toContain('data.level must be between 0 and 1');
    expect(validateEventData('SESSION', { kind: 'HACK' })[0]).toMatch(/must be one of/);
    expect(validateEventData('NETWORK', { protocol: 'TCP', remoteAddress: 'x', remotePort: 70000 })).toContain('data.remotePort must be ≤ 65535');
    expect(validateEventData('WEB_VISIT', { url: 'x'.repeat(3000) })[0]).toMatch(/exceeds/);
    expect(validateEventData('AGENT', null)).toEqual(['data must be an object']);
  });
});

describe('geofencing', () => {
  const home = { id: 'home', latitude: 44.4268, longitude: 26.1025, radiusM: 200 };
  const t = (m: number) => new Date(Date.UTC(2026, 10, 29, 12, m));

  it('computes great-circle distances', () => {
    expect(haversineMeters(44.4268, 26.1025, 44.4268, 26.1025)).toBe(0);
    const d = haversineMeters(44.4268, 26.1025, 45.7489, 21.2087); // Bucharest → Timișoara ≈ 415 km
    expect(d).toBeGreaterThan(410_000);
    expect(d).toBeLessThan(420_000);
  });

  it('emits ENTER on first fix inside and EXIT when leaving', () => {
    const r = evaluateGeofences(
      [home],
      [
        { latitude: 44.4268, longitude: 26.1025, accuracyM: 10, recordedAt: t(0) },
        { latitude: 44.4269, longitude: 26.1026, accuracyM: 10, recordedAt: t(5) },
        { latitude: 44.44, longitude: 26.12, accuracyM: 10, recordedAt: t(10) },
      ],
      new Map(),
    );
    expect(r.transitions.map((x) => x.transition)).toEqual(['ENTER', 'EXIT']);
    expect(r.state.get('home')).toBe(false);
  });

  it('treats the first fix outside as a baseline (no event) and orders by time', () => {
    const r = evaluateGeofences(
      [home],
      [
        { latitude: 44.4268, longitude: 26.1025, recordedAt: t(10) },
        { latitude: 44.44, longitude: 26.12, recordedAt: t(0) },
      ],
      new Map(),
    );
    expect(r.transitions).toEqual([{ geofenceId: 'home', transition: 'ENTER', at: t(10) }]);
  });

  it('ignores fixes whose accuracy circle straddles the boundary', () => {
    const edge = { latitude: 44.4268 + 190 / 111_320, longitude: 26.1025, accuracyM: 50, recordedAt: t(1) };
    const r = evaluateGeofences([home], [edge], new Map([['home', false]]));
    expect(r.transitions).toEqual([]);
    expect(r.state.get('home')).toBe(false);
  });
});

describe('usage aggregation', () => {
  it('sums per app and per local day, skipping invalid rows', () => {
    const rows = [
      { occurredAt: new Date('2026-11-28T21:30:00Z'), data: { packageName: 'a', appName: 'A', durationSec: 600 } }, // 23:30 Bucharest
      { occurredAt: new Date('2026-11-28T22:30:00Z'), data: { packageName: 'a', durationSec: 300 } }, // 00:30 next day
      { occurredAt: new Date('2026-11-29T10:00:00Z'), data: { packageName: 'b', appName: 'B', durationSec: 1200 } },
      { occurredAt: new Date('2026-11-29T10:00:00Z'), data: { packageName: 'c', durationSec: 0 } },
      { occurredAt: new Date('2026-11-29T10:00:00Z'), data: {} },
    ];
    const u = computeUsage(rows, 'Europe/Bucharest');
    expect(u.totalSec).toBe(2100);
    expect(u.byApp).toEqual([
      { packageName: 'b', appName: 'B', totalSec: 1200 },
      { packageName: 'a', appName: 'A', totalSec: 900 },
    ]);
    expect(u.byDay).toEqual([
      { date: '2026-11-28', totalSec: 600 },
      { date: '2026-11-29', totalSec: 1500 },
    ]);
    expect(dayKey(new Date('2026-11-28T22:30:00Z'), 'UTC')).toBe('2026-11-28');
  });

  it('decides online state from heartbeat interval', () => {
    const now = Date.parse('2026-11-29T12:00:00Z');
    expect(isOnline({ status: 'ACTIVE', lastSeenAt: new Date(now - 500_000) }, 300, now)).toBe(true);
    expect(isOnline({ status: 'ACTIVE', lastSeenAt: new Date(now - 700_000) }, 300, now)).toBe(false);
    expect(isOnline({ status: 'REVOKED', lastSeenAt: new Date(now) }, 300, now)).toBe(false);
    expect(isOnline({ status: 'ACTIVE', lastSeenAt: null }, 300, now)).toBe(false);
  });
});

describe('transparency notice', () => {
  it('is available in Romanian and English with every scope described', () => {
    const ro = policyText(undefined);
    const en = policyText('en');
    expect(ro.language).toBe('ro');
    expect(en.language).toBe('en');
    expect(ro.policyVersion).toBe(POLICY_VERSION);
    expect(ro.scopes).toHaveLength(12);
    expect(ro.body).toMatch(/nu citește mesaje/);
    expect(en.body).toMatch(/does not read messages/);
  });
});

describe('push provider tokens', () => {
  it('signs a verifiable RS256 Google assertion', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwt = buildGoogleAssertion('svc@proj.iam.gserviceaccount.com', privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), 1_700_000_000);
    const [h, c, s] = jwt.split('.');
    expect(JSON.parse(Buffer.from(c, 'base64url').toString())).toMatchObject({ iss: 'svc@proj.iam.gserviceaccount.com', exp: 1_700_003_600, aud: 'https://oauth2.googleapis.com/token' });
    expect(verify('RSA-SHA256', Buffer.from(`${h}.${c}`), publicKey, Buffer.from(s, 'base64url'))).toBe(true);
  });

  it('signs a verifiable ES256 APNs provider token', () => {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const jwt = buildApnsJwt('TEAM123456', 'KEY1234567', pem, 1_700_000_000);
    const [h, c, s] = jwt.split('.');
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ alg: 'ES256', kid: 'KEY1234567' });
    expect(Buffer.from(s, 'base64url')).toHaveLength(64);
    expect(verify('sha256', Buffer.from(`${h}.${c}`), { key: createPublicKey(pem), dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'))).toBe(true);
  });
});
