import { ActivityType } from '@prisma/client';

/**
 * Strict per-type validation of event `data` (API_DOCUMENTATION §3.4).
 * Unknown fields are rejected so agents cannot smuggle extra data in.
 */
type FieldKind = 'string' | 'int' | 'number' | 'bool' | { enum: readonly string[] } | 'unit';
interface FieldSpec {
  kind: FieldKind;
  required?: boolean;
  max?: number;
}

const s = (max = 512, required = true): FieldSpec => ({ kind: 'string', max, required });
const os = (max = 512): FieldSpec => s(max, false);
const e = (values: readonly string[], required = true): FieldSpec => ({ kind: { enum: values }, required });

export const EVENT_SCHEMAS: Record<ActivityType, Record<string, FieldSpec>> = {
  APP_USAGE: { packageName: s(255), appName: os(255), durationSec: { kind: 'int', required: true } },
  APP_INSTALLED: { packageName: s(255), appName: os(255), version: os(80) },
  APP_REMOVED: { packageName: s(255), appName: os(255), version: os(80) },
  SESSION: { kind: e(['LOGON', 'LOGOFF', 'LOCK', 'UNLOCK', 'BOOT', 'SHUTDOWN']), userName: os(120) },
  USB: { kind: e(['CONNECTED', 'DISCONNECTED']), deviceName: s(255), vendorId: os(16), productId: os(16), serial: os(128) },
  PRINT: { printerName: s(255), documentName: os(512), pages: { kind: 'int' }, userName: os(120) },
  FILE: { kind: e(['CREATED', 'CHANGED', 'DELETED', 'RENAMED']), path: s(1024), oldPath: os(1024), watchedRoot: s(1024) },
  NETWORK: {
    processName: os(255),
    protocol: e(['TCP', 'UDP']),
    remoteAddress: s(64),
    remotePort: { kind: 'int', required: true },
    localPort: { kind: 'int' },
    state: os(32),
  },
  WEB_VISIT: { url: s(2048), title: os(512), browser: os(64) },
  BATTERY: { level: { kind: 'unit', required: true }, charging: { kind: 'bool', required: true } },
  GEOFENCE: { geofenceId: s(36), transition: e(['ENTER', 'EXIT']) },
  POLICY_VIOLATION: { rule: e(['APP_BLOCKED', 'LIMIT_REACHED', 'DOWNTIME']), packageName: os(255), detail: os(500) },
  AGENT: { kind: e(['STARTED', 'STOPPED', 'UPDATED', 'ERROR']), message: os(1000) },
};

/** Fields encrypted at rest (personal / content-revealing values). */
export const SENSITIVE_FIELDS = new Set(['url', 'title', 'path', 'oldPath', 'documentName', 'remoteAddress', 'userName']);

export function validateEventData(type: ActivityType, data: unknown): string[] {
  const schema = EVENT_SCHEMAS[type];
  const errors: string[] = [];
  if (!data || typeof data !== 'object' || Array.isArray(data)) return ['data must be an object'];
  const obj = data as Record<string, unknown>;
  for (const key of Object.keys(obj)) if (!(key in schema)) errors.push(`data.${key} is not allowed for ${type}`);
  for (const [key, spec] of Object.entries(schema)) {
    const v = obj[key];
    if (v === undefined || v === null) {
      if (spec.required) errors.push(`data.${key} is required`);
      continue;
    }
    const k = spec.kind;
    if (k === 'string') {
      if (typeof v !== 'string') errors.push(`data.${key} must be a string`);
      else if (spec.max && v.length > spec.max) errors.push(`data.${key} exceeds ${spec.max} characters`);
    } else if (k === 'int') {
      if (!Number.isInteger(v) || (v as number) < 0) errors.push(`data.${key} must be a non-negative integer`);
    } else if (k === 'number') {
      if (typeof v !== 'number' || !Number.isFinite(v)) errors.push(`data.${key} must be a number`);
    } else if (k === 'unit') {
      if (typeof v !== 'number' || v < 0 || v > 1) errors.push(`data.${key} must be between 0 and 1`);
    } else if (k === 'bool') {
      if (typeof v !== 'boolean') errors.push(`data.${key} must be a boolean`);
    } else if (typeof v !== 'string' || !k.enum.includes(v)) {
      errors.push(`data.${key} must be one of ${k.enum.join(', ')}`);
    }
  }
  if (type === 'NETWORK' && typeof obj.remotePort === 'number' && obj.remotePort > 65535) errors.push('data.remotePort must be ≤ 65535');
  return errors;
}
