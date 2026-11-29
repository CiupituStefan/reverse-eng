import { ActivityType } from '@prisma/client';

export const CONSENT_SCOPES = [
  'DEVICE_INFO',
  'APP_USAGE',
  'APP_INVENTORY',
  'LOCATION',
  'WEB_HISTORY',
  'SESSIONS',
  'USB',
  'PRINT',
  'FILES',
  'NETWORK',
  'SCREENSHOTS',
  'PARENTAL_CONTROLS',
] as const;
export type ConsentScope = (typeof CONSENT_SCOPES)[number];

/** Which consent scope each activity type requires (API_DOCUMENTATION §2). */
export const SCOPE_FOR_ACTIVITY: Record<ActivityType, ConsentScope> = {
  APP_USAGE: 'APP_USAGE',
  APP_INSTALLED: 'APP_INVENTORY',
  APP_REMOVED: 'APP_INVENTORY',
  SESSION: 'SESSIONS',
  USB: 'USB',
  PRINT: 'PRINT',
  FILE: 'FILES',
  NETWORK: 'NETWORK',
  WEB_VISIT: 'WEB_HISTORY',
  BATTERY: 'DEVICE_INFO',
  AGENT: 'DEVICE_INFO',
  GEOFENCE: 'LOCATION',
  POLICY_VIOLATION: 'PARENTAL_CONTROLS',
};

/** Scopes that make sense on each platform; others are rejected at enrolment. */
export const PLATFORM_SCOPES: Record<'ANDROID' | 'IOS' | 'WINDOWS', ConsentScope[]> = {
  ANDROID: ['DEVICE_INFO', 'APP_USAGE', 'APP_INVENTORY', 'LOCATION', 'PARENTAL_CONTROLS'],
  IOS: ['DEVICE_INFO', 'LOCATION', 'PARENTAL_CONTROLS'],
  WINDOWS: [
    'DEVICE_INFO',
    'APP_USAGE',
    'APP_INVENTORY',
    'WEB_HISTORY',
    'SESSIONS',
    'USB',
    'PRINT',
    'FILES',
    'NETWORK',
    'SCREENSHOTS',
    'PARENTAL_CONTROLS',
  ],
};

export function missingScopes(types: ActivityType[], consented: readonly string[]) {
  const set = new Set(consented);
  const out: { type: ActivityType; requiredScope: ConsentScope }[] = [];
  for (const t of new Set(types)) {
    const s = SCOPE_FOR_ACTIVITY[t];
    if (!set.has(s)) out.push({ type: t, requiredScope: s });
  }
  return out;
}
