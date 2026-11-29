import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';

export interface AppLimit {
  packageName: string;
  dailyMinutes: number;
}
export interface Downtime {
  enabled: boolean;
  start: string;
  end: string;
  timezone: string;
}

export interface PolicyUpdate {
  heartbeatIntervalSec?: number;
  locationIntervalSec?: number;
  appLimits?: AppLimit[];
  blockedApps?: string[];
  downtime?: Downtime | null;
  watchedFolders?: string[];
  screenshotOnDemand?: boolean;
  geofenceIds?: string[];
}

@Injectable()
export class PolicyService {
  constructor(private readonly prisma: PrismaService) {}

  async ensure(deviceId: string) {
    return this.prisma.devicePolicy.upsert({ where: { deviceId }, update: {}, create: { deviceId } });
  }

  /** Policy as delivered to the agent (API §3.6). */
  async forDevice(deviceId: string, consentedScopes: string[]) {
    const [p, fences] = await Promise.all([
      this.ensure(deviceId),
      this.prisma.geofence.findMany({ where: { devices: { some: { deviceId } } }, orderBy: { name: 'asc' } }),
    ]);
    return {
      version: p.version,
      heartbeatIntervalSec: p.heartbeatIntervalSec,
      locationIntervalSec: p.locationIntervalSec,
      consentedScopes,
      geofences: consentedScopes.includes('LOCATION')
        ? fences.map((f) => ({ id: f.id, name: f.name, latitude: f.latitude, longitude: f.longitude, radiusM: f.radiusM }))
        : [],
      appLimits: (p.appLimits as unknown as AppLimit[]) ?? [],
      blockedApps: p.blockedApps,
      downtime: (p.downtime as unknown as Downtime | null) ?? null,
      watchedFolders: consentedScopes.includes('FILES') ? p.watchedFolders : [],
      screenshotOnDemand: consentedScopes.includes('SCREENSHOTS') && p.screenshotOnDemand,
    };
  }

  async adminView(organizationId: string, deviceId: string) {
    const device = await this.prisma.device.findFirst({ where: { id: deviceId, organizationId }, select: { id: true } });
    if (!device) throw new NotFoundException('Device not found');
    const [p, fences] = await Promise.all([
      this.ensure(deviceId),
      this.prisma.geofenceDevice.findMany({ where: { deviceId }, select: { geofenceId: true } }),
    ]);
    return {
      version: p.version,
      heartbeatIntervalSec: p.heartbeatIntervalSec,
      locationIntervalSec: p.locationIntervalSec,
      appLimits: p.appLimits,
      blockedApps: p.blockedApps,
      downtime: p.downtime,
      watchedFolders: p.watchedFolders,
      screenshotOnDemand: p.screenshotOnDemand,
      geofenceIds: fences.map((f) => f.geofenceId),
      updatedAt: p.updatedAt,
    };
  }

  async update(organizationId: string, deviceId: string, u: PolicyUpdate) {
    const device = await this.prisma.device.findFirst({ where: { id: deviceId, organizationId }, select: { id: true } });
    if (!device) throw new NotFoundException('Device not found');
    if (u.geofenceIds) {
      const n = await this.prisma.geofence.count({ where: { id: { in: u.geofenceIds }, organizationId } });
      if (n !== new Set(u.geofenceIds).size) throw new BadRequestException('Unknown geofence id');
    }
    await this.ensure(deviceId);
    await this.prisma.$transaction(async (tx) => {
      await tx.devicePolicy.update({
        where: { deviceId },
        data: {
          version: { increment: 1 },
          ...(u.heartbeatIntervalSec !== undefined && { heartbeatIntervalSec: u.heartbeatIntervalSec }),
          ...(u.locationIntervalSec !== undefined && { locationIntervalSec: u.locationIntervalSec }),
          ...(u.appLimits !== undefined && { appLimits: u.appLimits as unknown as Prisma.InputJsonValue }),
          ...(u.blockedApps !== undefined && { blockedApps: [...new Set(u.blockedApps)] }),
          ...(u.downtime !== undefined && { downtime: u.downtime === null ? Prisma.DbNull : (u.downtime as unknown as Prisma.InputJsonValue) }),
          ...(u.watchedFolders !== undefined && { watchedFolders: [...new Set(u.watchedFolders)] }),
          ...(u.screenshotOnDemand !== undefined && { screenshotOnDemand: u.screenshotOnDemand }),
        },
      });
      if (u.geofenceIds) {
        await tx.geofenceDevice.deleteMany({ where: { deviceId } });
        if (u.geofenceIds.length) await tx.geofenceDevice.createMany({ data: [...new Set(u.geofenceIds)].map((geofenceId) => ({ geofenceId, deviceId })) });
      }
    });
    return this.adminView(organizationId, deviceId);
  }

  async bumpVersion(deviceIds: string[]) {
    if (!deviceIds.length) return;
    for (const id of deviceIds) await this.ensure(id);
    await this.prisma.devicePolicy.updateMany({ where: { deviceId: { in: deviceIds } }, data: { version: { increment: 1 } } });
  }
}
