import { BadRequestException } from '@nestjs/common';

export function parseDate(v: string | undefined, name: string): Date | undefined {
  if (v === undefined || v === '') return undefined;
  const t = Date.parse(v);
  if (Number.isNaN(t)) throw new BadRequestException(`${name} must be an ISO-8601 date`);
  return new Date(t);
}

export function parseLimit(v: string | undefined, def: number, max: number): number {
  if (v === undefined || v === '') return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new BadRequestException('limit must be a positive integer');
  return Math.min(n, max);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function parseCursor(v: string | undefined): string | undefined {
  if (!v) return undefined;
  if (!UUID_RE.test(v)) throw new BadRequestException('cursor is invalid');
  return v;
}

export function parseEnum<T extends string>(v: string | undefined, values: readonly T[], name: string): T | undefined {
  if (!v) return undefined;
  if (!values.includes(v as T)) throw new BadRequestException(`${name} must be one of ${values.join(', ')}`);
  return v as T;
}

/** Default range: last `days` days ending now. */
export function range(fromS: string | undefined, toS: string | undefined, days = 7) {
  const to = parseDate(toS, 'to') ?? new Date();
  const from = parseDate(fromS, 'from') ?? new Date(to.getTime() - days * 24 * 3600 * 1000);
  if (from > to) throw new BadRequestException('from must be before to');
  if (to.getTime() - from.getTime() > 366 * 24 * 3600 * 1000) throw new BadRequestException('range must not exceed 366 days');
  return { from, to };
}
