import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ActivityType, Device, Prisma } from '@prisma/client';
import { AuditService } from '../common/audit.service';
import { APP_CONFIG, AppConfig } from '../common/config';
import { CryptoService } from '../common/crypto.service';
import { PrismaService } from '../common/prisma.service';
import { StorageService } from '../common/storage.service';
import { DeviceService } from '../device-api/device.service';
import { PolicyService } from '../policies/policy.service';
import { PushService } from '../push/push.service';
import { CreateCommandDto, UpdateDeviceDto } from './devices.dto';

const PAIRING_TTL_MS = 15 * 60 * 1000;
const COMMAND_TTL_MS = 24 * 3600 * 1000;

export function isOnline(d: Pick<Device, 'lastSeenAt' | 'status'>, heartbeatSec: number, now = Date.now()) {
  return d.status === 'ACTIVE' && !!d.lastSeenAt && now - d.lastSeenAt.getTime() <= heartbeatSec * 2000;
}

export function dayKey(d: Date, timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

@Injectable()
export class DevicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly policies: PolicyService,
    private readonly push: PushService,
    private readonly deviceApi: DeviceService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async getOwned(organizationId: string, id: string) {
    const d = await this.prisma.device.findFirst({ where: { id, organizationId } });
    if (!d) throw new NotFoundException('Device not found');
    return d;
  }

  async createPairingCode(organizationId: string, userId: string, label: string | undefined, platform: 'ANDROID' | 'IOS' | 'WINDOWS' | undefined, ip: string | null) {
    const code = CryptoService.generatePairingCode();
    const expiresAt = new Date(Date.now() + PAIRING_TTL_MS);
    const row = await this.prisma.pairingCode.create({
      data: { organizationId, codeHash: CryptoService.sha256(CryptoService.normalizePairingCode(code)), label, platform, expiresAt },
    });
    await this.audit.record({ organizationId, actorType: 'USER', actorId: userId, action: 'pairing_code.created', targetType: 'PairingCode', targetId: row.id, ip, metadata: { platform: platform ?? null } });
    const enrollUrl = `custos://enroll?server=${encodeURIComponent(this.config.publicBaseUrl)}&code=${code}`;
    return { code, expiresAt, enrollUrl };
  }

  async list(organizationId: string, filter: { status?: string; platform?: string }) {
    const where: Prisma.DeviceWhereInput = { organizationId };
    if (filter.status === 'ACTIVE' || filter.status === 'REVOKED') where.status = filter.status;
    if (filter.platform === 'ANDROID' || filter.platform === 'IOS' || filter.platform === 'WINDOWS') where.platform = filter.platform;
    const devices = await this.prisma.device.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: { policy: { select: { heartbeatIntervalSec: true } }, consents: { where: { supersededAt: null }, take: 1, orderBy: { createdAt: 'desc' } } },
    });
    return devices.map((d) => this.summary(d, d.policy?.heartbeatIntervalSec ?? 300, d.consents[0]?.scopes ?? []));
  }

  private summary(d: Device, heartbeatSec: number, scopes: string[]) {
    return {
      id: d.id,
      name: d.name,
      platform: d.platform,
      model: d.model,
      osVersion: d.osVersion,
      agentVersion: d.agentVersion,
      status: d.status,
      lastSeenAt: d.lastSeenAt,
      online: isOnline(d, heartbeatSec),
      battery: d.batteryLevel === null ? null : { level: d.batteryLevel, charging: d.batteryCharging },
      network: d.network,
      consentedScopes: scopes,
      notes: d.notes,
      createdAt: d.createdAt,
      revokedAt: d.revokedAt,
    };
  }

  async get(organizationId: string, id: string) {
    const d = await this.prisma.device.findFirst({
      where: { id, organizationId },
      include: {
        policy: true,
        permissions: { orderBy: { name: 'asc' } },
        consents: { orderBy: { createdAt: 'desc' }, take: 10 },
      },
    });
    if (!d) throw new NotFoundException('Device not found');
    const since = new Date(Date.now() - 24 * 3600 * 1000);
    const [events24h, lastLoc, pushEnabled] = await Promise.all([
      this.prisma.deviceActivity.count({ where: { deviceId: id, createdAt: { gte: since } } }),
      this.prisma.location.findFirst({ where: { deviceId: id }, orderBy: { recordedAt: 'desc' } }),
      Promise.resolve(!!d.pushProvider),
    ]);
    const active = d.consents.find((c) => !c.supersededAt) ?? null;
    return {
      ...this.summary(d, d.policy?.heartbeatIntervalSec ?? 300, active?.scopes ?? []),
      permissions: d.permissions.map((p) => ({ name: p.name, state: p.state, updatedAt: p.updatedAt })),
      activeConsent: active,
      consentHistory: d.consents,
      pushEnabled,
      stats: {
        events24h,
        lastLocation: lastLoc
          ? { latitude: this.crypto.decryptNumber(lastLoc.latitudeEnc), longitude: this.crypto.decryptNumber(lastLoc.longitudeEnc), accuracyM: lastLoc.accuracyM, recordedAt: lastLoc.recordedAt }
          : null,
      },
    };
  }

  async update(organizationId: string, id: string, dto: UpdateDeviceDto, userId: string, ip: string | null) {
    await this.getOwned(organizationId, id);
    await this.prisma.device.update({ where: { id }, data: { name: dto.name, notes: dto.notes } });
    await this.audit.record({ organizationId, actorType: 'USER', actorId: userId, action: 'device.updated', targetType: 'Device', targetId: id, ip });
    return this.get(organizationId, id);
  }

  async revoke(organizationId: string, id: string, userId: string, ip: string | null) {
    await this.getOwned(organizationId, id);
    await this.prisma.device.update({ where: { id }, data: { status: 'REVOKED', revokedAt: new Date() } });
    await this.prisma.deviceCommand.updateMany({ where: { deviceId: id, status: { in: ['PENDING', 'DELIVERED'] } }, data: { status: 'EXPIRED' } });
    await this.audit.record({ organizationId, actorType: 'USER', actorId: userId, action: 'device.revoked', targetType: 'Device', targetId: id, ip });
    return this.get(organizationId, id);
  }

  /** GDPR erasure: removes the device and every row/file that belongs to it. */
  async remove(organizationId: string, id: string, purge: boolean, userId: string, ip: string | null) {
    const d = await this.getOwned(organizationId, id);
    if (!purge) {
      await this.revoke(organizationId, id, userId, ip);
      return { deleted: false, revoked: true };
    }
    const counts = await this.prisma.$transaction(async (tx) => {
      const c = {
        activities: await tx.deviceActivity.count({ where: { deviceId: id } }),
        locations: await tx.location.count({ where: { deviceId: id } }),
        screenshots: await tx.screenshot.count({ where: { deviceId: id } }),
      };
      if (d.tokenHash) await tx.revokedDeviceToken.upsert({ where: { tokenHash: d.tokenHash }, update: {}, create: { tokenHash: d.tokenHash, deviceId: id } });
      await tx.device.delete({ where: { id } }); // cascades to all child tables
      return c;
    });
    await this.storage.deletePrefix(`screenshots/${id}`);
    await this.audit.record({ organizationId, actorType: 'USER', actorId: userId, action: 'device.deleted', targetType: 'Device', targetId: id, ip, metadata: { name: d.name, purged: counts } });
    return { deleted: true, purged: counts };
  }

  async export(organizationId: string, id: string, userId: string, ip: string | null) {
    const base = await this.get(organizationId, id);
    const [activities, locations, applications, commands, screenshots] = await Promise.all([
      this.prisma.deviceActivity.findMany({ where: { deviceId: id }, orderBy: { occurredAt: 'asc' } }),
      this.prisma.location.findMany({ where: { deviceId: id }, orderBy: { recordedAt: 'asc' } }),
      this.prisma.application.findMany({ where: { deviceId: id }, orderBy: { packageName: 'asc' } }),
      this.prisma.deviceCommand.findMany({ where: { deviceId: id }, orderBy: { createdAt: 'asc' } }),
      this.prisma.screenshot.findMany({ where: { deviceId: id }, select: { id: true, capturedAt: true, mimeType: true, sizeBytes: true, sha256: true } }),
    ]);
    await this.audit.record({ organizationId, actorType: 'USER', actorId: userId, action: 'device.exported', targetType: 'Device', targetId: id, ip });
    return {
      exportedAt: new Date().toISOString(),
      device: base,
      activities: activities.map((a) => ({ id: a.id, type: a.type, occurredAt: a.occurredAt, endedAt: a.endedAt, data: this.deviceApi.decryptData(a.data) })),
      locations: locations.map((l) => this.decodeLocation(l)),
      applications,
      commands,
      screenshots,
    };
  }

  decodeLocation(l: { id: string; latitudeEnc: string; longitudeEnc: string; accuracyM: number | null; altitudeM?: number | null; speedMps?: number | null; recordedAt: Date; source: string }) {
    return {
      id: l.id,
      latitude: this.crypto.decryptNumber(l.latitudeEnc),
      longitude: this.crypto.decryptNumber(l.longitudeEnc),
      accuracyM: l.accuracyM,
      altitudeM: l.altitudeM ?? null,
      speedMps: l.speedMps ?? null,
      recordedAt: l.recordedAt,
      source: l.source,
    };
  }

  // ---- Monitoring --------------------------------------------------------

  async activity(organizationId: string, id: string, q: { type?: ActivityType; from?: Date; to?: Date; limit: number; cursor?: string }) {
    await this.getOwned(organizationId, id);
    const items = await this.prisma.deviceActivity.findMany({
      where: { deviceId: id, ...(q.type && { type: q.type }), occurredAt: { gte: q.from, lte: q.to } },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    });
    const hasMore = items.length > q.limit;
    if (hasMore) items.pop();
    return {
      items: items.map((a) => ({ id: a.id, type: a.type, occurredAt: a.occurredAt, endedAt: a.endedAt, data: this.deviceApi.decryptData(a.data), createdAt: a.createdAt })),
      nextCursor: hasMore ? items[items.length - 1].id : null,
    };
  }

  async usage(organizationId: string, id: string, from: Date, to: Date) {
    await this.getOwned(organizationId, id);
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { timezone: true } });
    const rows = await this.prisma.deviceActivity.findMany({ where: { deviceId: id, type: 'APP_USAGE', occurredAt: { gte: from, lte: to } }, select: { occurredAt: true, data: true } });
    return computeUsage(rows, org.timezone);
  }

  async locations(organizationId: string, id: string, from: Date | undefined, to: Date | undefined, limit: number) {
    await this.getOwned(organizationId, id);
    const rows = await this.prisma.location.findMany({ where: { deviceId: id, recordedAt: { gte: from, lte: to } }, orderBy: { recordedAt: 'desc' }, take: limit });
    return rows.reverse().map((l) => this.decodeLocation(l));
  }

  async applications(organizationId: string, id: string) {
    await this.getOwned(organizationId, id);
    return this.prisma.application.findMany({ where: { deviceId: id }, orderBy: [{ isSystem: 'asc' }, { appName: 'asc' }] });
  }

  async screenshots(organizationId: string, id: string) {
    await this.getOwned(organizationId, id);
    return this.prisma.screenshot.findMany({ where: { deviceId: id }, orderBy: { capturedAt: 'desc' }, select: { id: true, capturedAt: true, mimeType: true, sizeBytes: true, commandId: true, createdAt: true } });
  }

  async screenshotImage(organizationId: string, screenshotId: string, userId: string, ip: string | null) {
    const s = await this.prisma.screenshot.findFirst({ where: { id: screenshotId, device: { organizationId } } });
    if (!s) throw new NotFoundException('Screenshot not found');
    const data = await this.storage.get(s.storageKey);
    if (CryptoService.sha256(data) !== s.sha256) throw new Error('Screenshot integrity check failed');
    await this.audit.record({ organizationId, actorType: 'USER', actorId: userId, action: 'screenshot.viewed', targetType: 'Screenshot', targetId: s.id, ip });
    return { data, mimeType: s.mimeType };
  }

  async createCommand(organizationId: string, id: string, dto: CreateCommandDto, userId: string, ip: string | null) {
    const d = await this.prisma.device.findFirst({ where: { id, organizationId }, include: { consents: { where: { supersededAt: null }, take: 1 }, policy: true } });
    if (!d) throw new NotFoundException('Device not found');
    if (d.status !== 'ACTIVE') throw new BadRequestException('Device is revoked');
    const scopes = d.consents[0]?.scopes ?? [];
    let payload: Record<string, unknown> = {};
    if (dto.type === 'CAPTURE_SCREENSHOT') {
      if (d.platform !== 'WINDOWS') throw new BadRequestException('Screenshots are only available on Windows devices');
      if (!scopes.includes('SCREENSHOTS')) throw new BadRequestException('The device user has not consented to screenshots');
      if (!d.policy?.screenshotOnDemand) throw new BadRequestException('Enable "screenshotOnDemand" in the device policy first');
    }
    if (dto.type === 'LOCATE_NOW' && !scopes.includes('LOCATION')) throw new BadRequestException('The device user has not consented to location');
    if (dto.type === 'SHOW_MESSAGE') {
      const title = dto.payload?.title;
      const body = dto.payload?.body;
      if (typeof title !== 'string' || !title.trim() || title.length > 100 || typeof body !== 'string' || !body.trim() || body.length > 1000) {
        throw new BadRequestException('SHOW_MESSAGE needs payload { title (≤100), body (≤1000) }');
      }
      payload = { title: title.trim(), body: body.trim() };
    }
    const cmd = await this.prisma.deviceCommand.create({
      data: { deviceId: id, type: dto.type, payload: payload as Prisma.InputJsonValue, expiresAt: new Date(Date.now() + COMMAND_TTL_MS) },
    });
    await this.audit.record({ organizationId, actorType: 'USER', actorId: userId, action: 'command.created', targetType: 'DeviceCommand', targetId: cmd.id, ip, metadata: { type: dto.type, deviceId: id } });
    const push = await this.push.wakeDevice(id);
    return { ...cmd, push };
  }

  async commands(organizationId: string, id: string) {
    await this.getOwned(organizationId, id);
    return this.prisma.deviceCommand.findMany({ where: { deviceId: id }, orderBy: { createdAt: 'desc' }, take: 100 });
  }

  async enqueuePolicyRefresh(deviceId: string, organizationId: string, userId: string, ip: string | null, changed: string[]) {
    await this.audit.record({ organizationId, actorType: 'USER', actorId: userId, action: 'policy.updated', targetType: 'Device', targetId: deviceId, ip, metadata: { changed } });
    const d = await this.prisma.device.findUnique({ where: { id: deviceId }, select: { status: true } });
    if (d?.status !== 'ACTIVE') return;
    await this.prisma.deviceCommand.create({ data: { deviceId, type: 'REFRESH_POLICY', expiresAt: new Date(Date.now() + COMMAND_TTL_MS) } });
    await this.push.wakeDevice(deviceId);
  }
}

/** Aggregates APP_USAGE events into totals per app and per local day. */
export function computeUsage(rows: { occurredAt: Date; data: Prisma.JsonValue }[], timeZone: string) {
  const byApp = new Map<string, { packageName: string; appName: string | null; totalSec: number }>();
  const byDay = new Map<string, number>();
  let totalSec = 0;
  for (const r of rows) {
    const d = (r.data ?? {}) as { packageName?: string; appName?: string; durationSec?: number };
    const sec = Number.isFinite(d.durationSec) ? Math.max(0, d.durationSec!) : 0;
    if (!d.packageName || sec === 0) continue;
    totalSec += sec;
    const a = byApp.get(d.packageName) ?? { packageName: d.packageName, appName: d.appName ?? null, totalSec: 0 };
    a.totalSec += sec;
    if (!a.appName && d.appName) a.appName = d.appName;
    byApp.set(d.packageName, a);
    const k = dayKey(r.occurredAt, timeZone);
    byDay.set(k, (byDay.get(k) ?? 0) + sec);
  }
  return {
    totalSec,
    byApp: [...byApp.values()].sort((a, b) => b.totalSec - a.totalSec),
    byDay: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, totalSec]) => ({ date, totalSec })),
  };
}
