/** Typed runtime configuration, validated once at startup. */
export interface AppConfig {
  port: number;
  databaseUrl: string;
  redisUrl: string | null;
  publicBaseUrl: string;
  dashboardOrigin: string;
  cookieSecure: boolean;
  storageDir: string;
  dataEncryptionKey: Buffer;
  jwtSecret: string;
  accessTokenTtlSec: number;
  refreshTokenTtlSec: number;
  trustProxy: boolean;
  fcm: { projectId: string; clientEmail: string; privateKey: string } | null;
  apns: { teamId: string; keyId: string; privateKey: string; bundleId: string; production: boolean } | null;
  version: string;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name];
  if (!v || !v.trim()) throw new Error(`Missing required environment variable ${name}`);
  return v.trim();
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const key = Buffer.from(required(env, 'DATA_ENCRYPTION_KEY'), 'base64');
  if (key.length !== 32) throw new Error('DATA_ENCRYPTION_KEY must be 32 bytes, base64-encoded');
  const jwtSecret = required(env, 'JWT_SECRET');
  if (jwtSecret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters');

  const fcm =
    env.FCM_PROJECT_ID && env.FCM_CLIENT_EMAIL && env.FCM_PRIVATE_KEY
      ? {
          projectId: env.FCM_PROJECT_ID,
          clientEmail: env.FCM_CLIENT_EMAIL,
          privateKey: env.FCM_PRIVATE_KEY.replace(/\\n/g, '\n'),
        }
      : null;
  const apns =
    env.APNS_TEAM_ID && env.APNS_KEY_ID && env.APNS_PRIVATE_KEY && env.APNS_BUNDLE_ID
      ? {
          teamId: env.APNS_TEAM_ID,
          keyId: env.APNS_KEY_ID,
          privateKey: env.APNS_PRIVATE_KEY.replace(/\\n/g, '\n'),
          bundleId: env.APNS_BUNDLE_ID,
          production: env.APNS_PRODUCTION === 'true',
        }
      : null;

  return {
    port: Number(env.PORT ?? 4000),
    databaseUrl: required(env, 'DATABASE_URL'),
    redisUrl: env.REDIS_URL?.trim() || null,
    publicBaseUrl: (env.PUBLIC_BASE_URL ?? 'http://localhost:4000').replace(/\/$/, ''),
    dashboardOrigin: env.DASHBOARD_ORIGIN ?? 'http://localhost:3000',
    cookieSecure: env.COOKIE_SECURE !== 'false',
    storageDir: env.STORAGE_DIR ?? './storage',
    dataEncryptionKey: key,
    jwtSecret,
    accessTokenTtlSec: Number(env.ACCESS_TOKEN_TTL_SEC ?? 900),
    refreshTokenTtlSec: Number(env.REFRESH_TOKEN_TTL_SEC ?? 30 * 24 * 3600),
    trustProxy: env.TRUST_PROXY === 'true',
    fcm,
    apns,
    version: env.npm_package_version ?? '1.0.0',
  };
}

export const APP_CONFIG = Symbol('APP_CONFIG');
