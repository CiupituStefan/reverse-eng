/**
 * E2E environment: reuse backend/.env but point at the dedicated test database
 * (TEST_DATABASE_URL) and a temporary storage directory. Migrations are applied
 * once per Jest run.
 */
import { execSync } from 'child_process';
import { mkdtempSync, readFileSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const envFile = join(__dirname, '..', '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
if (!process.env.TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL must be set for e2e tests');
if (process.env.TEST_DATABASE_URL === process.env.DATABASE_URL) throw new Error('TEST_DATABASE_URL must differ from DATABASE_URL');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), 'custos-e2e-'));
process.env.COOKIE_SECURE = 'false';
process.env.RATE_LIMIT_PER_MINUTE = '100000';
process.env.AUTH_RATE_LIMIT_PER_MINUTE = '100000';
process.env.PUBLIC_BASE_URL = 'https://custos.test';
// Isolated Redis logical DB so rate-limit state never leaks between runs or into dev data.
if (process.env.REDIS_URL) {
  process.env.REDIS_URL = process.env.REDIS_URL.replace(/\/\d*$/, '') + '/15';
  try {
    execSync(`redis-cli -u ${process.env.REDIS_URL} FLUSHDB`, { stdio: 'ignore' });
  } catch {
    /* redis-cli missing: tests still run, rate-limit state may persist */
  }
}

if (!process.env.CUSTOS_E2E_MIGRATED) {
  execSync('npx prisma migrate deploy', { cwd: join(__dirname, '..'), stdio: 'ignore', env: process.env });
  process.env.CUSTOS_E2E_MIGRATED = '1';
}
