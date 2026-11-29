import { randomBytes } from 'crypto';
import { ActivityType } from '@prisma/client';
import { missingScopes, PLATFORM_SCOPES, SCOPE_FOR_ACTIVITY } from './consent';
import { CryptoService } from './crypto.service';
import { loadConfig } from './config';
import { HybridThrottlerStorage } from './throttler-storage';
import { parseDate, parseLimit, range } from './query';

const crypto = new CryptoService({ dataEncryptionKey: randomBytes(32) });

describe('CryptoService', () => {
  it('round-trips strings and produces a fresh IV each time', () => {
    const a = crypto.encrypt('C:\\Users\\Ana\\secret.docx');
    const b = crypto.encrypt('C:\\Users\\Ana\\secret.docx');
    expect(a).toMatch(/^enc:v1:/);
    expect(a).not.toEqual(b);
    expect(crypto.decrypt(a)).toBe('C:\\Users\\Ana\\secret.docx');
  });

  it('round-trips numbers with full precision', () => {
    expect(crypto.decryptNumber(crypto.encryptNumber(44.426765123))).toBe(44.426765123);
  });

  it('rejects tampered ciphertext (GCM authentication)', () => {
    const enc = crypto.encrypt('hello');
    const raw = Buffer.from(enc.slice(7), 'base64');
    raw[raw.length - 1] ^= 0xff;
    expect(() => crypto.decrypt('enc:v1:' + raw.toString('base64'))).toThrow();
  });

  it('rejects decryption with a different key', () => {
    const other = new CryptoService({ dataEncryptionKey: randomBytes(32) });
    expect(() => other.decrypt(crypto.encrypt('x'))).toThrow();
  });

  it('generates and normalises pairing codes without ambiguous characters', () => {
    for (let i = 0; i < 200; i++) {
      const c = CryptoService.generatePairingCode();
      expect(c).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    }
    expect(CryptoService.normalizePairingCode(' k7q2-9mzx ')).toBe('K7Q29MZX');
  });

  it('compares secrets in constant time and handles length mismatch', () => {
    expect(CryptoService.safeEqual('abc', 'abc')).toBe(true);
    expect(CryptoService.safeEqual('abc', 'abd')).toBe(false);
    expect(CryptoService.safeEqual('abc', 'abcd')).toBe(false);
  });
});

describe('consent rules', () => {
  it('maps every activity type to a scope', () => {
    for (const t of Object.values(ActivityType)) expect(SCOPE_FOR_ACTIVITY[t]).toBeDefined();
  });

  it('reports missing scopes once per type', () => {
    expect(missingScopes(['USB', 'USB', 'BATTERY', 'APP_USAGE'] as ActivityType[], ['DEVICE_INFO', 'APP_USAGE'])).toEqual([{ type: 'USB', requiredScope: 'USB' }]);
    expect(missingScopes(['BATTERY'] as ActivityType[], ['DEVICE_INFO'])).toEqual([]);
  });

  it('does not offer screenshots or file monitoring on mobile platforms', () => {
    expect(PLATFORM_SCOPES.IOS).not.toContain('SCREENSHOTS');
    expect(PLATFORM_SCOPES.ANDROID).not.toContain('SCREENSHOTS');
    expect(PLATFORM_SCOPES.IOS).not.toContain('APP_USAGE'); // Screen Time data cannot leave the device
    for (const p of Object.values(PLATFORM_SCOPES)) expect(p).toContain('DEVICE_INFO');
  });
});

describe('loadConfig', () => {
  const base = { DATABASE_URL: 'postgresql://x', DATA_ENCRYPTION_KEY: randomBytes(32).toString('base64'), JWT_SECRET: 'x'.repeat(40) };
  it('accepts a valid environment', () => {
    const c = loadConfig(base);
    expect(c.dataEncryptionKey.length).toBe(32);
    expect(c.cookieSecure).toBe(true);
  });
  it('rejects short keys and secrets', () => {
    expect(() => loadConfig({ ...base, DATA_ENCRYPTION_KEY: randomBytes(16).toString('base64') })).toThrow(/32 bytes/);
    expect(() => loadConfig({ ...base, JWT_SECRET: 'short' })).toThrow(/32 characters/);
    expect(() => loadConfig({ ...base, DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
  });
});

describe('HybridThrottlerStorage (memory fallback)', () => {
  it('blocks after the limit and reports block duration', async () => {
    const s = new HybridThrottlerStorage({ available: false, client: null } as never);
    for (let i = 1; i <= 3; i++) expect((await s.increment('k', 60_000, 3, 30_000, 'default')).isBlocked).toBe(false);
    const r = await s.increment('k', 60_000, 3, 30_000, 'default');
    expect(r.isBlocked).toBe(true);
    expect(r.timeToBlockExpire).toBe(30);
    expect((await s.increment('other', 60_000, 3, 30_000, 'default')).isBlocked).toBe(false);
  });
});

describe('query helpers', () => {
  it('parses dates, limits and ranges', () => {
    expect(parseDate(undefined, 'from')).toBeUndefined();
    expect(() => parseDate('nope', 'from')).toThrow();
    expect(parseLimit('9999', 100, 500)).toBe(500);
    expect(() => parseLimit('-1', 100, 500)).toThrow();
    const r = range(undefined, undefined, 7);
    expect(r.to.getTime() - r.from.getTime()).toBe(7 * 86400000);
    expect(() => range('2026-02-01', '2026-01-01')).toThrow();
    expect(() => range('2020-01-01', '2026-01-01')).toThrow(/366/);
  });
});
