import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../common/prisma.service';
import { StorageService } from '../common/storage.service';
import { NotificationsService } from '../notifications/notifications.service';

const DAY = 24 * 3600 * 1000;

/** Background housekeeping: retention enforcement and offline detection. */
@Injectable()
export class JobsService {
  private readonly logger = new Logger(JobsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async scheduledRetention() {
    await this.enforceRetention().catch((e) => this.logger.error(`Retention failed: ${(e as Error).message}`));
  }

  @Cron(CronExpression.EVERY_5_MINUTES)
  async scheduledOffline() {
    await this.detectOffline().catch((e) => this.logger.error(`Offline detection failed: ${(e as Error).message}`));
  }

  /** Deletes data older than each organisation's retention settings. */
  async enforceRetention(now = new Date()) {
    const orgs = await this.prisma.organization.findMany({ include: { settings: true } });
    const totals: Record<string, number> = { activities: 0, locations: 0, screenshots: 0, notifications: 0, auditLogs: 0, sessions: 0, pairingCodes: 0, commands: 0 };
    for (const org of orgs) {
      const s = org.settings ?? (await this.prisma.setting.create({ data: { organizationId: org.id } }));
      const cutoff = (days: number) => new Date(now.getTime() - days * DAY);
      const dev = { device: { organizationId: org.id } };

      totals.activities += (await this.prisma.deviceActivity.deleteMany({ where: { ...dev, occurredAt: { lt: cutoff(s.retentionActivityDays) } } })).count;
      totals.locations += (await this.prisma.location.deleteMany({ where: { ...dev, recordedAt: { lt: cutoff(s.retentionLocationDays) } } })).count;

      const oldShots = await this.prisma.screenshot.findMany({ where: { ...dev, capturedAt: { lt: cutoff(s.retentionScreenshotDays) } }, select: { id: true, storageKey: true } });
      for (const shot of oldShots) await this.storage.delete(shot.storageKey);
      totals.screenshots += (await this.prisma.screenshot.deleteMany({ where: { id: { in: oldShots.map((x) => x.id) } } })).count;

      totals.notifications += (
        await this.prisma.notification.deleteMany({
          where: { createdAt: { lt: cutoff(s.retentionNotificationDays) }, OR: [{ device: { organizationId: org.id } }, { user: { organizationId: org.id } }] },
        })
      ).count;
      totals.auditLogs += (await this.prisma.auditLog.deleteMany({ where: { organizationId: org.id, createdAt: { lt: cutoff(s.retentionAuditDays) } } })).count;
      totals.commands += (await this.prisma.deviceCommand.deleteMany({ where: { ...dev, createdAt: { lt: cutoff(s.retentionActivityDays) } } })).count;
    }
    totals.sessions = (await this.prisma.session.deleteMany({ where: { OR: [{ expiresAt: { lt: now } }, { revokedAt: { lt: new Date(now.getTime() - 30 * DAY) } }] } })).count;
    totals.pairingCodes = (await this.prisma.pairingCode.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - DAY) } } })).count;
    await this.audit.record({ actorType: 'SYSTEM', action: 'retention.enforced', metadata: totals });
    return totals;
  }

  /** Raises DEVICE_OFFLINE once per outage for active devices silent longer than the threshold. */
  async detectOffline(now = new Date()) {
    const settings = await this.prisma.setting.findMany();
    const thresholds = new Map(settings.map((s) => [s.organizationId, s.offlineAlertMinutes]));
    const candidates = await this.prisma.device.findMany({ where: { status: 'ACTIVE', offlineNotifiedAt: null, lastSeenAt: { not: null } } });
    let raised = 0;
    for (const d of candidates) {
      const minutes = thresholds.get(d.organizationId) ?? 60;
      if (now.getTime() - d.lastSeenAt!.getTime() < minutes * 60_000) continue;
      const claimed = await this.prisma.device.updateMany({ where: { id: d.id, offlineNotifiedAt: null }, data: { offlineNotifiedAt: now } });
      if (claimed.count !== 1) continue;
      raised++;
      await this.notifications.create({
        organizationId: d.organizationId,
        deviceId: d.id,
        type: 'DEVICE_OFFLINE',
        severity: 'WARNING',
        title: `${d.name} nu mai răspunde`,
        body: `Ultima conexiune: ${d.lastSeenAt!.toISOString()}. Pragul configurat: ${minutes} minute.`,
        data: { lastSeenAt: d.lastSeenAt },
      });
    }
    return { raised };
  }
}
