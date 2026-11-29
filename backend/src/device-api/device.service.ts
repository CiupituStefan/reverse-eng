import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ActivityType, Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { AuditService } from '../common/audit.service';
import { DevicePrincipal } from '../common/auth.guards';
import { missingScopes, PLATFORM_SCOPES } from '../common/consent';
import { CryptoService } from '../common/crypto.service';
import { PrismaService } from '../common/prisma.service';
import { StorageService } from '../common/storage.service';
import { evaluateGeofences } from '../geofences/geo';
import { NotificationsService } from '../notifications/notifications.service';
import { PolicyService } from '../policies/policy.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { ApplicationsDto, CommandResultDto, ConsentDto, EnrollDto, EventsBatchDto, HeartbeatDto, LocationsBatchDto, PermissionDto, PushTokenDto } from './device.dto';
import { SENSITIVE_FIELDS, validateEventData } from './event-schema';
import { POLICY_VERSION } from './policy-text';

export const LOW_BATTERY_THRESHOLD = 0.15;
const LOW_BATTERY_REPEAT_MS = 6 * 3600 * 1000;
const MAX_SCREENSHOT_BYTES = 8 * 1024 * 1024;
const MAX_CLOCK_SKEW_MS = 10 * 60 * 1000;
const MAX_EVENT_AGE_MS = 30 * 24 * 3600 * 1000;

@Injectable()
export class DeviceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly policies: PolicyService,
    private readonly realtime: RealtimeGateway,
    private readonly storage: StorageService,
  ) {}

  private validateConsent(platform: 'ANDROID' | 'IOS' | 'WINDOWS', c: ConsentDto) {
    if (c.policyVersion !== POLICY_VERSION) {
      throw new ConflictException({ error: 'PolicyVersionMismatch', message: `Transparency notice changed; current version is ${POLICY_VERSION}` });
    }
    if (!c.scopes.includes('DEVICE_INFO')) throw new BadRequestException('consent.scopes must include DEVICE_INFO');
    const allowed = new Set<string>(PLATFORM_SCOPES[platform]);
    const bad = c.scopes.filter((s) => !allowed.has(s));
    if (bad.length) throw new BadRequestException({ message: `Scopes not supported on ${platform}`, details: bad });
  }

  async enroll(dto: EnrollDto, ip: string | null) {
    const codeHash = CryptoService.sha256(CryptoService.normalizePairingCode(dto.pairingCode));
    const code = await this.prisma.pairingCode.findUnique({ where: { codeHash } });
    if (!code) throw new NotFoundException('Unknown pairing code');
    if (code.usedAt) throw new ConflictException('Pairing code already used');
    if (code.expiresAt < new Date()) throw new ConflictException('Pairing code expired');
    if (code.platform && code.platform !== dto.platform) throw new ConflictException(`Pairing code is for ${code.platform}`);
    this.validateConsent(dto.platform, dto.consent);

    const deviceToken = CryptoService.randomToken(48);
    const scopes = [...new Set(dto.consent.scopes)];
    const device = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.pairingCode.updateMany({ where: { id: code.id, usedAt: null }, data: { usedAt: new Date() } });
      if (claimed.count !== 1) throw new ConflictException('Pairing code already used');
      const d = await tx.device.create({
        data: {
          organizationId: code.organizationId,
          name: dto.deviceName,
          platform: dto.platform,
          model: dto.model,
          osVersion: dto.osVersion,
          agentVersion: dto.agentVersion,
          hardwareIdHash: dto.hardwareId ? CryptoService.sha256(dto.hardwareId) : null,
          tokenHash: CryptoService.sha256(deviceToken),
          lastSeenAt: new Date(),
          consents: {
            create: {
              policyVersion: dto.consent.policyVersion,
              acceptedBy: dto.consent.acceptedBy,
              acceptedAt: dto.consent.acceptedAt ? new Date(dto.consent.acceptedAt) : new Date(),
              scopes,
              ip,
            },
          },
          policy: { create: {} },
        },
      });
      await tx.pairingCode.update({ where: { id: code.id }, data: { deviceId: d.id } });
      return d;
    });

    await this.audit.record({
      organizationId: device.organizationId,
      actorType: 'DEVICE',
      actorId: device.id,
      action: 'device.enrolled',
      targetType: 'Device',
      targetId: device.id,
      ip,
      metadata: { platform: device.platform, scopes, policyVersion: dto.consent.policyVersion },
    });
    await this.notifications.create({
      organizationId: device.organizationId,
      deviceId: device.id,
      type: 'DEVICE_ENROLLED',
      title: 'Dispozitiv nou asociat',
      body: `${device.name} (${device.platform}) a fost asociat. Acord acceptat de ${dto.consent.acceptedBy}.`,
    });
    const policy = await this.policies.forDevice(device.id, scopes);
    return { deviceId: device.id, deviceToken, heartbeatIntervalSec: policy.heartbeatIntervalSec, policy };
  }

  async heartbeat(p: DevicePrincipal, dto: HeartbeatDto) {
    const now = new Date();
    const device = await this.prisma.device.update({
      where: { id: p.deviceId },
      data: {
        lastSeenAt: now,
        offlineNotifiedAt: null,
        ...(dto.agentVersion && { agentVersion: dto.agentVersion }),
        ...(dto.osVersion && { osVersion: dto.osVersion }),
        ...(dto.network && { network: dto.network }),
        ...(dto.battery && { batteryLevel: dto.battery.level, batteryCharging: dto.battery.charging }),
      },
    });

    if (dto.permissions?.length) await this.syncPermissions(p, device.name, dto.permissions);
    if (dto.battery) await this.maybeLowBattery(p, device.name, dto.battery.level, dto.battery.charging, device.lowBatteryNotifiedAt);

    const [pendingCommands, policy] = await Promise.all([
      this.prisma.deviceCommand.count({ where: { deviceId: p.deviceId, status: 'PENDING', expiresAt: { gt: now } } }),
      this.policies.ensure(p.deviceId),
    ]);
    this.realtime.emit(p.organizationId, 'device.updated', {
      id: device.id,
      lastSeenAt: device.lastSeenAt,
      online: true,
      battery: device.batteryLevel === null ? null : { level: device.batteryLevel, charging: device.batteryCharging },
      status: device.status,
    });
    return { serverTime: now.toISOString(), pendingCommands, policyVersion: policy.version, heartbeatIntervalSec: policy.heartbeatIntervalSec };
  }

  private async syncPermissions(p: DevicePrincipal, deviceName: string, perms: PermissionDto[]) {
    const existing = await this.prisma.devicePermission.findMany({ where: { deviceId: p.deviceId } });
    const byName = new Map(existing.map((e) => [e.name, e.state]));
    const changes: string[] = [];
    let revoked = false;
    for (const perm of perms) {
      const prev = byName.get(perm.name);
      if (prev === perm.state) continue;
      await this.prisma.devicePermission.upsert({
        where: { deviceId_name: { deviceId: p.deviceId, name: perm.name } },
        update: { state: perm.state },
        create: { deviceId: p.deviceId, name: perm.name, state: perm.state },
      });
      if (prev !== undefined) {
        changes.push(`${perm.name}: ${prev} → ${perm.state}`);
        if (prev === 'GRANTED') revoked = true;
      }
    }
    if (changes.length) {
      await this.notifications.create({
        organizationId: p.organizationId,
        deviceId: p.deviceId,
        type: 'PERMISSION_CHANGED',
        severity: revoked ? 'WARNING' : 'INFO',
        title: `Permisiuni modificate pe ${deviceName}`,
        body: changes.join('; '),
        data: { changes },
      });
    }
  }

  private async maybeLowBattery(p: DevicePrincipal, deviceName: string, level: number, charging: boolean, lastNotified: Date | null) {
    if (charging || level > LOW_BATTERY_THRESHOLD) return;
    if (lastNotified && Date.now() - lastNotified.getTime() < LOW_BATTERY_REPEAT_MS) return;
    await this.prisma.device.update({ where: { id: p.deviceId }, data: { lowBatteryNotifiedAt: new Date() } });
    await this.notifications.create({
      organizationId: p.organizationId,
      deviceId: p.deviceId,
      type: 'BATTERY_LOW',
      severity: 'WARNING',
      title: `Baterie descărcată: ${deviceName}`,
      body: `Nivelul bateriei este ${Math.round(level * 100)}%.`,
      data: { level },
    });
  }

  private checkTimestamps(dates: (string | undefined)[], label: string) {
    const now = Date.now();
    for (const d of dates) {
      if (!d) continue;
      const t = Date.parse(d);
      if (t > now + MAX_CLOCK_SKEW_MS) throw new BadRequestException(`${label} is in the future`);
      if (t < now - MAX_EVENT_AGE_MS) throw new BadRequestException(`${label} is older than 30 days`);
    }
  }

  private encryptData(data: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(data)) out[k] = SENSITIVE_FIELDS.has(k) && typeof v === 'string' ? this.crypto.encrypt(v) : v;
    return out;
  }

  decryptData(data: Prisma.JsonValue): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries((data ?? {}) as Record<string, unknown>)) {
      out[k] = CryptoService.isEncrypted(v) ? this.crypto.decrypt(v) : v;
    }
    return out;
  }

  async ingestEvents(p: DevicePrincipal, dto: EventsBatchDto) {
    const missing = missingScopes(dto.events.map((e) => e.type as ActivityType), p.consentedScopes);
    if (missing.length) throw new ForbiddenException({ error: 'ConsentRequired', message: 'Event types without consent', details: missing });

    const errors: string[] = [];
    dto.events.forEach((e, i) => {
      for (const msg of validateEventData(e.type as ActivityType, e.data)) errors.push(`events[${i}].${msg}`);
      if (JSON.stringify(e.data).length > 8192) errors.push(`events[${i}].data exceeds 8 KB`);
      if (e.endedAt && Date.parse(e.endedAt) < Date.parse(e.occurredAt)) errors.push(`events[${i}].endedAt is before occurredAt`);
    });
    if (errors.length) throw new BadRequestException({ message: 'Validation failed', details: errors });
    this.checkTimestamps(dto.events.flatMap((e) => [e.occurredAt, e.endedAt]), 'event timestamp');

    const ids = [...new Set(dto.events.map((e) => e.clientEventId))];
    const existing = await this.prisma.deviceActivity.findMany({ where: { deviceId: p.deviceId, clientEventId: { in: ids } }, select: { clientEventId: true } });
    const seen = new Set(existing.map((e) => e.clientEventId));
    const fresh = dto.events.filter((e) => {
      if (seen.has(e.clientEventId)) return false;
      seen.add(e.clientEventId);
      return true;
    });

    const res = await this.prisma.deviceActivity.createMany({
      data: fresh.map((e) => ({
        deviceId: p.deviceId,
        clientEventId: e.clientEventId,
        type: e.type as ActivityType,
        occurredAt: new Date(e.occurredAt),
        endedAt: e.endedAt ? new Date(e.endedAt) : null,
        data: this.encryptData(e.data) as Prisma.InputJsonValue,
      })),
      skipDuplicates: true,
    });
    const device = await this.prisma.device.update({ where: { id: p.deviceId }, data: { lastSeenAt: new Date() } });

    for (const e of fresh) {
      if (e.type === 'BATTERY') {
        const d = await this.prisma.device.findUniqueOrThrow({ where: { id: p.deviceId }, select: { lowBatteryNotifiedAt: true } });
        await this.maybeLowBattery(p, device.name, e.data.level as number, e.data.charging as boolean, d.lowBatteryNotifiedAt);
      } else if (e.type === 'POLICY_VIOLATION') {
        const rule = String(e.data.rule);
        const label = { APP_BLOCKED: 'Aplicație restricționată', LIMIT_REACHED: 'Limită de timp atinsă', DOWNTIME: 'Utilizare în timpul programului de odihnă' }[rule] ?? rule;
        await this.notifications.create({
          organizationId: p.organizationId,
          deviceId: p.deviceId,
          type: 'POLICY_VIOLATION',
          severity: 'WARNING',
          title: `${label}: ${device.name}`,
          body: [e.data.packageName, e.data.detail].filter(Boolean).join(' — ') || label,
          data: { rule, packageName: e.data.packageName ?? null },
        });
      }
    }
    if (res.count) this.realtime.emit(p.organizationId, 'activity.created', { deviceId: p.deviceId, count: res.count });
    return { accepted: res.count, duplicates: dto.events.length - res.count };
  }

  async ingestLocations(p: DevicePrincipal, dto: LocationsBatchDto) {
    if (!p.consentedScopes.includes('LOCATION')) {
      throw new ForbiddenException({ error: 'ConsentRequired', message: 'Location data without consent', details: [{ requiredScope: 'LOCATION' }] });
    }
    this.checkTimestamps(dto.locations.map((l) => l.recordedAt), 'recordedAt');

    const ids = [...new Set(dto.locations.map((l) => l.clientEventId))];
    const existing = await this.prisma.location.findMany({ where: { deviceId: p.deviceId, clientEventId: { in: ids } }, select: { clientEventId: true } });
    const seen = new Set(existing.map((e) => e.clientEventId));
    const fresh = dto.locations.filter((l) => {
      if (seen.has(l.clientEventId)) return false;
      seen.add(l.clientEventId);
      return true;
    });

    const res = await this.prisma.location.createMany({
      data: fresh.map((l) => ({
        deviceId: p.deviceId,
        clientEventId: l.clientEventId,
        latitudeEnc: this.crypto.encryptNumber(l.latitude),
        longitudeEnc: this.crypto.encryptNumber(l.longitude),
        accuracyM: l.accuracyM ?? null,
        altitudeM: l.altitudeM ?? null,
        speedMps: l.speedMps ?? null,
        source: l.source,
        recordedAt: new Date(l.recordedAt),
      })),
      skipDuplicates: true,
    });

    const geofenceTransitions = fresh.length ? await this.applyGeofences(p, fresh) : [];
    const device = await this.prisma.device.update({ where: { id: p.deviceId }, data: { lastSeenAt: new Date() } });
    if (fresh.length) {
      const latest = [...fresh].sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt))[0];
      this.realtime.emit(p.organizationId, 'location.created', { deviceId: device.id, latitude: latest.latitude, longitude: latest.longitude, recordedAt: latest.recordedAt });
    }
    return { accepted: res.count, duplicates: dto.locations.length - res.count, geofenceTransitions };
  }

  private async applyGeofences(p: DevicePrincipal, points: LocationsBatchDto['locations']) {
    const fences = await this.prisma.geofence.findMany({ where: { devices: { some: { deviceId: p.deviceId } } } });
    if (!fences.length) return [];
    const states = await this.prisma.geofenceState.findMany({ where: { deviceId: p.deviceId } });
    const { transitions, state } = evaluateGeofences(
      fences,
      points.map((pt) => ({ latitude: pt.latitude, longitude: pt.longitude, accuracyM: pt.accuracyM, recordedAt: new Date(pt.recordedAt) })),
      new Map(states.map((s) => [s.geofenceId, s.inside])),
    );
    for (const [geofenceId, inside] of state) {
      const prev = states.find((s) => s.geofenceId === geofenceId);
      if (prev && prev.inside === inside) continue;
      const changedAt = transitions.filter((t) => t.geofenceId === geofenceId).at(-1)?.at ?? new Date();
      await this.prisma.geofenceState.upsert({
        where: { geofenceId_deviceId: { geofenceId, deviceId: p.deviceId } },
        update: { inside, changedAt },
        create: { geofenceId, deviceId: p.deviceId, inside, changedAt },
      });
    }
    if (transitions.length) {
      const device = await this.prisma.device.findUniqueOrThrow({ where: { id: p.deviceId }, select: { name: true } });
      await this.prisma.deviceActivity.createMany({
        data: transitions.map((t) => ({
          deviceId: p.deviceId,
          clientEventId: `srv-${randomUUID()}`,
          type: 'GEOFENCE' as const,
          occurredAt: t.at,
          data: { geofenceId: t.geofenceId, transition: t.transition, source: 'server' },
        })),
      });
      for (const t of transitions) {
        const f = fences.find((x) => x.id === t.geofenceId)!;
        if ((t.transition === 'ENTER' && !f.notifyOnEnter) || (t.transition === 'EXIT' && !f.notifyOnExit)) continue;
        await this.notifications.create({
          organizationId: p.organizationId,
          deviceId: p.deviceId,
          type: t.transition === 'ENTER' ? 'GEOFENCE_ENTER' : 'GEOFENCE_EXIT',
          title: `${device.name} ${t.transition === 'ENTER' ? 'a intrat în' : 'a ieșit din'} „${f.name}”`,
          body: `La ${t.at.toISOString()}`,
          data: { geofenceId: f.id, transition: t.transition, at: t.at },
        });
      }
    }
    return transitions.map((t) => ({ geofenceId: t.geofenceId, transition: t.transition }));
  }

  policy(p: DevicePrincipal) {
    return this.policies.forDevice(p.deviceId, p.consentedScopes);
  }

  async pullCommands(p: DevicePrincipal) {
    const now = new Date();
    await this.prisma.deviceCommand.updateMany({ where: { deviceId: p.deviceId, status: { in: ['PENDING', 'DELIVERED'] }, expiresAt: { lt: now } }, data: { status: 'EXPIRED' } });
    const commands = await this.prisma.deviceCommand.findMany({ where: { deviceId: p.deviceId, status: 'PENDING' }, orderBy: { createdAt: 'asc' }, take: 50 });
    if (commands.length) {
      await this.prisma.deviceCommand.updateMany({ where: { id: { in: commands.map((c) => c.id) }, status: 'PENDING' }, data: { status: 'DELIVERED', deliveredAt: now } });
    }
    return { commands: commands.map((c) => ({ id: c.id, type: c.type, payload: c.payload, createdAt: c.createdAt, expiresAt: c.expiresAt })) };
  }

  async commandResult(p: DevicePrincipal, id: string, dto: CommandResultDto) {
    const res = await this.prisma.deviceCommand.updateMany({
      where: { id, deviceId: p.deviceId, status: { in: ['PENDING', 'DELIVERED'] } },
      data: {
        status: dto.status,
        resultMessage: dto.message ?? null,
        resultData: (dto.data ?? undefined) as Prisma.InputJsonValue | undefined,
        completedAt: new Date(),
      },
    });
    if (res.count === 0) throw new NotFoundException('Command not found or already completed');
    return { ok: true };
  }

  async saveScreenshot(p: DevicePrincipal, file: Express.Multer.File | undefined, capturedAt: string, commandId?: string) {
    if (p.platform !== 'WINDOWS') throw new ForbiddenException('Screenshots are only supported for Windows agents');
    if (!p.consentedScopes.includes('SCREENSHOTS')) {
      throw new ForbiddenException({ error: 'ConsentRequired', message: 'Screenshot without consent', details: [{ requiredScope: 'SCREENSHOTS' }] });
    }
    if (!file) throw new BadRequestException('file is required');
    if (file.size > MAX_SCREENSHOT_BYTES) throw new PayloadTooLargeException('Screenshot exceeds 8 MB');
    const b = file.buffer;
    const isPng = b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const isJpeg = b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    if (!isPng && !isJpeg) throw new UnsupportedMediaTypeException('Only PNG or JPEG images are accepted');
    this.checkTimestamps([capturedAt], 'capturedAt');
    if (commandId) {
      const cmd = await this.prisma.deviceCommand.findFirst({ where: { id: commandId, deviceId: p.deviceId, type: 'CAPTURE_SCREENSHOT' } });
      if (!cmd) throw new NotFoundException('Command not found');
    }
    const id = randomUUID();
    const storageKey = `screenshots/${p.deviceId}/${id}.bin`;
    await this.storage.put(storageKey, b);
    await this.prisma.screenshot.create({
      data: {
        id,
        deviceId: p.deviceId,
        commandId: commandId ?? null,
        storageKey,
        mimeType: isPng ? 'image/png' : 'image/jpeg',
        sizeBytes: b.length,
        sha256: CryptoService.sha256(b),
        capturedAt: new Date(capturedAt),
      },
    });
    await this.audit.record({ organizationId: p.organizationId, actorType: 'DEVICE', actorId: p.deviceId, action: 'screenshot.uploaded', targetType: 'Screenshot', targetId: id });
    return { id };
  }

  async replaceApplications(p: DevicePrincipal, dto: ApplicationsDto) {
    if (!p.consentedScopes.includes('APP_INVENTORY')) {
      throw new ForbiddenException({ error: 'ConsentRequired', message: 'App inventory without consent', details: [{ requiredScope: 'APP_INVENTORY' }] });
    }
    const incoming = new Map(dto.applications.map((a) => [a.packageName, a]));
    const current = await this.prisma.application.findMany({ where: { deviceId: p.deviceId } });
    const currentNames = new Set(current.map((c) => c.packageName));
    const added = [...incoming.values()].filter((a) => !currentNames.has(a.packageName));
    const removed = current.filter((c) => !incoming.has(c.packageName));
    const isFirstSync = current.length === 0;
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      if (removed.length) await tx.application.deleteMany({ where: { deviceId: p.deviceId, packageName: { in: removed.map((r) => r.packageName) } } });
      for (const a of incoming.values()) {
        await tx.application.upsert({
          where: { deviceId_packageName: { deviceId: p.deviceId, packageName: a.packageName } },
          update: { appName: a.appName ?? null, version: a.version ?? null, isSystem: a.isSystem ?? false },
          create: { deviceId: p.deviceId, packageName: a.packageName, appName: a.appName ?? null, version: a.version ?? null, isSystem: a.isSystem ?? false },
        });
      }
      // The first inventory is a baseline, not a series of "installs".
      if (!isFirstSync && (added.length || removed.length)) {
        await tx.deviceActivity.createMany({
          data: [
            ...added.map((a) => ({ deviceId: p.deviceId, clientEventId: `srv-${randomUUID()}`, type: 'APP_INSTALLED' as const, occurredAt: now, data: { packageName: a.packageName, appName: a.appName ?? null, version: a.version ?? null } })),
            ...removed.map((r) => ({ deviceId: p.deviceId, clientEventId: `srv-${randomUUID()}`, type: 'APP_REMOVED' as const, occurredAt: now, data: { packageName: r.packageName, appName: r.appName, version: r.version } })),
          ],
        });
      }
    });
    return { count: incoming.size, added: isFirstSync ? 0 : added.length, removed: removed.length };
  }

  async setPushToken(p: DevicePrincipal, dto: PushTokenDto) {
    if (dto.provider === 'APNS' && p.platform !== 'IOS') throw new BadRequestException('APNS tokens are only valid for iOS devices');
    await this.prisma.device.update({ where: { id: p.deviceId }, data: { pushProvider: dto.provider, pushTokenEnc: this.crypto.encrypt(dto.token) } });
    return { ok: true };
  }

  async updateConsent(p: DevicePrincipal, dto: ConsentDto, ip: string | null) {
    this.validateConsent(p.platform, dto);
    const scopes = [...new Set(dto.scopes)];
    const removedScopes = p.consentedScopes.filter((s) => !scopes.includes(s));
    const device = await this.prisma.$transaction(async (tx) => {
      await tx.consentRecord.updateMany({ where: { deviceId: p.deviceId, supersededAt: null }, data: { supersededAt: new Date() } });
      await tx.consentRecord.create({
        data: { deviceId: p.deviceId, policyVersion: dto.policyVersion, acceptedBy: dto.acceptedBy, acceptedAt: dto.acceptedAt ? new Date(dto.acceptedAt) : new Date(), scopes, ip },
      });
      return tx.device.findUniqueOrThrow({ where: { id: p.deviceId } });
    });
    await this.policies.bumpVersion([p.deviceId]);
    await this.audit.record({ organizationId: p.organizationId, actorType: 'DEVICE', actorId: p.deviceId, action: 'consent.updated', targetType: 'Device', targetId: p.deviceId, ip, metadata: { scopes, removedScopes } });
    if (removedScopes.length) {
      await this.notifications.create({
        organizationId: p.organizationId,
        deviceId: p.deviceId,
        type: 'CONSENT_WITHDRAWN',
        severity: 'WARNING',
        title: `Acord retras parțial: ${device.name}`,
        body: `${dto.acceptedBy} a retras: ${removedScopes.join(', ')}. Colectarea acestor date s-a oprit.`,
        data: { removedScopes },
      });
    }
    return { scopes, policyVersion: dto.policyVersion };
  }

  async selfUnenroll(p: DevicePrincipal, ip: string | null) {
    const d = await this.prisma.device.update({ where: { id: p.deviceId }, data: { status: 'REVOKED', revokedAt: new Date() } });
    await this.prisma.deviceCommand.updateMany({ where: { deviceId: p.deviceId, status: { in: ['PENDING', 'DELIVERED'] } }, data: { status: 'EXPIRED' } });
    await this.audit.record({ organizationId: p.organizationId, actorType: 'DEVICE', actorId: p.deviceId, action: 'device.self_unenrolled', targetType: 'Device', targetId: p.deviceId, ip });
    await this.notifications.create({
      organizationId: p.organizationId,
      deviceId: p.deviceId,
      type: 'CONSENT_WITHDRAWN',
      severity: 'WARNING',
      title: `${d.name} s-a deconectat`,
      body: 'Utilizatorul dispozitivului a ales să se deconecteze. Colectarea s-a oprit.',
    });
    this.realtime.emit(p.organizationId, 'device.updated', { id: d.id, lastSeenAt: d.lastSeenAt, online: false, battery: null, status: d.status });
  }
}
