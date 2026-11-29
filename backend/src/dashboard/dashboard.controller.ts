import { BadRequestException, Body, Controller, Get, Inject, Injectable, Put, Query, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { Response } from 'express';
import { AuditService } from '../common/audit.service';
import { AdminAuth, AdminPrincipal, ClientIp, CurrentAdmin } from '../common/auth.guards';
import { APP_CONFIG, AppConfig } from '../common/config';
import { PrismaService } from '../common/prisma.service';
import { parseCursor, parseLimit, range } from '../common/query';
import { RedisService } from '../common/redis.service';
import { DeviceService } from '../device-api/device.service';
import { computeUsage, dayKey, isOnline } from '../devices/devices.service';
import { NotificationsService } from '../notifications/notifications.service';

const startedAt = Date.now();

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly notifications: NotificationsService,
    private readonly deviceApi: DeviceService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async health() {
    let database: 'ok' | 'unavailable' = 'ok';
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      database = 'unavailable';
    }
    return { status: database === 'ok' ? 'ok' : 'degraded', database, redis: await this.redis.ping(), version: this.config.version };
  }

  async summary(organizationId: string) {
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: organizationId } });
    const devices = await this.prisma.device.findMany({ where: { organizationId }, include: { policy: { select: { heartbeatIntervalSec: true } } } });
    const since = new Date(Date.now() - 13 * 24 * 3600 * 1000);
    since.setUTCHours(0, 0, 0, 0);
    const deviceIds = devices.map((d) => d.id);
    const [events, unread, recentNotifications, recentActivity, health] = await Promise.all([
      this.prisma.deviceActivity.findMany({ where: { deviceId: { in: deviceIds }, occurredAt: { gte: since } }, select: { occurredAt: true } }),
      this.notifications.unreadCount(organizationId),
      this.notifications.list(organizationId, { limit: 5 }),
      this.prisma.deviceActivity.findMany({
        where: { deviceId: { in: deviceIds } },
        orderBy: { occurredAt: 'desc' },
        take: 10,
        include: { device: { select: { id: true, name: true, platform: true } } },
      }),
      this.health(),
    ]);
    const counts = new Map<string, number>();
    for (let i = 0; i < 14; i++) counts.set(dayKey(new Date(since.getTime() + i * 86400000), org.timezone), 0);
    for (const e of events) {
      const k = dayKey(e.occurredAt, org.timezone);
      if (counts.has(k)) counts.set(k, counts.get(k)! + 1);
    }
    const lastSync = devices.reduce<Date | null>((acc, d) => (d.lastSeenAt && (!acc || d.lastSeenAt > acc) ? d.lastSeenAt : acc), null);
    return {
      devices: {
        total: devices.length,
        active: devices.filter((d) => d.status === 'ACTIVE').length,
        online: devices.filter((d) => isOnline(d, d.policy?.heartbeatIntervalSec ?? 300)).length,
        revoked: devices.filter((d) => d.status === 'REVOKED').length,
      },
      lastSyncAt: lastSync,
      unreadNotifications: unread,
      recentNotifications: recentNotifications.items,
      recentActivity: recentActivity.map((a) => ({ id: a.id, type: a.type, occurredAt: a.occurredAt, device: a.device, data: this.deviceApi.decryptData(a.data) })),
      eventsByDay: [...counts.entries()].map(([date, count]) => ({ date, count })),
      byPlatform: {
        ANDROID: devices.filter((d) => d.platform === 'ANDROID').length,
        IOS: devices.filter((d) => d.platform === 'IOS').length,
        WINDOWS: devices.filter((d) => d.platform === 'WINDOWS').length,
      },
      system: { database: health.database, redis: health.redis, uptimeSec: Math.round((Date.now() - startedAt) / 1000), version: this.config.version },
    };
  }
}

export class RetentionDto {
  @IsOptional() @IsInt() @Min(1) @Max(3650) activity?: number;
  @IsOptional() @IsInt() @Min(1) @Max(3650) locations?: number;
  @IsOptional() @IsInt() @Min(1) @Max(3650) screenshots?: number;
  @IsOptional() @IsInt() @Min(1) @Max(3650) notifications?: number;
  @IsOptional() @IsInt() @Min(30) @Max(3650) auditLogs?: number;
}

export class SettingsDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => RetentionDto)
  retentionDays?: RetentionDto;

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(10080)
  offlineAlertMinutes?: number;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;
}

function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  // Neutralise spreadsheet formula injection.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

@ApiTags('dashboard')
@AdminAuth()
@Controller()
export class DashboardController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get('dashboard/summary')
  summary(@CurrentAdmin() a: AdminPrincipal) {
    return this.dashboard.summary(a.organizationId);
  }

  @Get('reports/usage')
  async usageReport(
    @CurrentAdmin() a: AdminPrincipal,
    @ClientIp() ip: string | null,
    @Res({ passthrough: true }) res: Response,
    @Query('deviceId') deviceId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('format') format?: string,
  ) {
    const r = range(from, to, 7);
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: a.organizationId } });
    const devices = await this.prisma.device.findMany({ where: { organizationId: a.organizationId, ...(deviceId && { id: parseCursor(deviceId) }) }, select: { id: true, name: true, platform: true } });
    const report = [];
    for (const d of devices) {
      const rows = await this.prisma.deviceActivity.findMany({ where: { deviceId: d.id, type: 'APP_USAGE', occurredAt: { gte: r.from, lte: r.to } }, select: { occurredAt: true, data: true } });
      report.push({ device: d, ...computeUsage(rows, org.timezone) });
    }
    const rowCount = report.reduce((n, x) => n + x.byApp.length, 0);
    await this.prisma.report.create({
      data: { deviceId: deviceId ? devices[0]?.id ?? null : null, kind: 'usage', format: format === 'csv' ? 'CSV' : 'JSON', rangeFrom: r.from, rangeTo: r.to, rowCount, generatedBy: a.userId },
    });
    await this.audit.record({ organizationId: a.organizationId, actorType: 'USER', actorId: a.userId, action: 'report.generated', ip, metadata: { kind: 'usage', deviceId: deviceId ?? null, format: format ?? 'json' } });
    if (format === 'csv') {
      const lines = ['device,platform,packageName,appName,totalSeconds,totalMinutes'];
      for (const x of report) for (const app of x.byApp) lines.push([x.device.name, x.device.platform, app.packageName, app.appName, app.totalSec, Math.round(app.totalSec / 60)].map(csvCell).join(','));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="custos-usage-${r.from.toISOString().slice(0, 10)}_${r.to.toISOString().slice(0, 10)}.csv"`);
      return '﻿' + lines.join('\r\n') + '\r\n';
    }
    return { from: r.from, to: r.to, devices: report };
  }

  @Get('audit-logs')
  async auditLogs(@CurrentAdmin() a: AdminPrincipal, @Query('action') action?: string, @Query('limit') limit?: string, @Query('cursor') cursor?: string) {
    const take = parseLimit(limit, 100, 500);
    const c = parseCursor(cursor);
    const items = await this.prisma.auditLog.findMany({
      where: { OR: [{ organizationId: a.organizationId }, { organizationId: null }], ...(action && { action: { startsWith: action.slice(0, 80) } }) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(c ? { cursor: { id: c }, skip: 1 } : {}),
    });
    const hasMore = items.length > take;
    if (hasMore) items.pop();
    return { items, nextCursor: hasMore ? items[items.length - 1].id : null };
  }

  @Get('settings')
  async settings(@CurrentAdmin() a: AdminPrincipal) {
    const [s, org] = await Promise.all([
      this.prisma.setting.upsert({ where: { organizationId: a.organizationId }, update: {}, create: { organizationId: a.organizationId } }),
      this.prisma.organization.findUniqueOrThrow({ where: { id: a.organizationId } }),
    ]);
    return {
      retentionDays: { activity: s.retentionActivityDays, locations: s.retentionLocationDays, screenshots: s.retentionScreenshotDays, notifications: s.retentionNotificationDays, auditLogs: s.retentionAuditDays },
      offlineAlertMinutes: s.offlineAlertMinutes,
      timezone: org.timezone,
      organizationName: org.name,
    };
  }

  @Put('settings')
  async updateSettings(@CurrentAdmin() a: AdminPrincipal, @Body() dto: SettingsDto, @ClientIp() ip: string | null) {
    if (dto.timezone) {
      try {
        new Intl.DateTimeFormat('en', { timeZone: dto.timezone });
      } catch {
        throw new BadRequestException('Unknown timezone');
      }
      await this.prisma.organization.update({ where: { id: a.organizationId }, data: { timezone: dto.timezone } });
    }
    const r = dto.retentionDays ?? {};
    await this.prisma.setting.upsert({
      where: { organizationId: a.organizationId },
      create: { organizationId: a.organizationId },
      update: {},
    });
    await this.prisma.setting.update({
      where: { organizationId: a.organizationId },
      data: {
        retentionActivityDays: r.activity,
        retentionLocationDays: r.locations,
        retentionScreenshotDays: r.screenshots,
        retentionNotificationDays: r.notifications,
        retentionAuditDays: r.auditLogs,
        offlineAlertMinutes: dto.offlineAlertMinutes,
      },
    });
    await this.audit.record({ organizationId: a.organizationId, actorType: 'USER', actorId: a.userId, action: 'settings.updated', ip, metadata: dto as Record<string, unknown> });
    return this.settings(a);
  }
}

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  health() {
    return this.dashboard.health();
  }
}
