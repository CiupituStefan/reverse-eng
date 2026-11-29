import { Body, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, BadRequestException, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PartialType } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsLatitude, IsLongitude, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import { AuditService } from '../common/audit.service';
import { AdminAuth, AdminPrincipal, ClientIp, CurrentAdmin } from '../common/auth.guards';
import { PrismaService } from '../common/prisma.service';
import { PolicyService } from '../policies/policy.service';

export class CreateGeofenceDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name: string;

  @IsLatitude()
  latitude: number;

  @IsLongitude()
  longitude: number;

  @IsInt()
  @Min(25)
  @Max(50000)
  radiusM: number;

  @IsOptional()
  @IsBoolean()
  notifyOnEnter?: boolean;

  @IsOptional()
  @IsBoolean()
  notifyOnExit?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('4', { each: true })
  deviceIds?: string[];
}

export class UpdateGeofenceDto extends PartialType(CreateGeofenceDto) {}

@Injectable()
export class GeofencesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: PolicyService,
    private readonly audit: AuditService,
  ) {}

  private view(g: { id: string; name: string; latitude: number; longitude: number; radiusM: number; notifyOnEnter: boolean; notifyOnExit: boolean; createdAt: Date; updatedAt: Date; devices: { deviceId: string }[] }) {
    const { devices, ...rest } = g;
    return { ...rest, deviceIds: devices.map((d) => d.deviceId) };
  }

  async list(organizationId: string) {
    const rows = await this.prisma.geofence.findMany({ where: { organizationId }, orderBy: { name: 'asc' }, include: { devices: { select: { deviceId: true } } } });
    return rows.map((r) => this.view(r));
  }

  private async checkDevices(organizationId: string, ids: string[] | undefined) {
    if (!ids?.length) return;
    const n = await this.prisma.device.count({ where: { id: { in: ids }, organizationId } });
    if (n !== new Set(ids).size) throw new BadRequestException('Unknown device id');
  }

  async create(organizationId: string, dto: CreateGeofenceDto, userId: string, ip: string | null) {
    await this.checkDevices(organizationId, dto.deviceIds);
    const ids = [...new Set(dto.deviceIds ?? [])];
    const g = await this.prisma.geofence.create({
      data: {
        organizationId,
        name: dto.name,
        latitude: dto.latitude,
        longitude: dto.longitude,
        radiusM: dto.radiusM,
        notifyOnEnter: dto.notifyOnEnter ?? true,
        notifyOnExit: dto.notifyOnExit ?? true,
        devices: { create: ids.map((deviceId) => ({ deviceId })) },
      },
      include: { devices: { select: { deviceId: true } } },
    });
    await this.policies.bumpVersion(ids);
    await this.audit.record({ organizationId, actorType: 'USER', actorId: userId, action: 'geofence.created', targetType: 'Geofence', targetId: g.id, ip });
    return this.view(g);
  }

  async update(organizationId: string, id: string, dto: UpdateGeofenceDto, userId: string, ip: string | null) {
    const existing = await this.prisma.geofence.findFirst({ where: { id, organizationId }, include: { devices: true } });
    if (!existing) throw new NotFoundException('Geofence not found');
    await this.checkDevices(organizationId, dto.deviceIds);
    const affected = new Set(existing.devices.map((d) => d.deviceId));
    const g = await this.prisma.$transaction(async (tx) => {
      if (dto.deviceIds) {
        await tx.geofenceDevice.deleteMany({ where: { geofenceId: id } });
        await tx.geofenceDevice.createMany({ data: [...new Set(dto.deviceIds)].map((deviceId) => ({ geofenceId: id, deviceId })) });
        dto.deviceIds.forEach((d) => affected.add(d));
      }
      const geometryChanged = dto.latitude !== undefined || dto.longitude !== undefined || dto.radiusM !== undefined;
      if (geometryChanged) await tx.geofenceState.deleteMany({ where: { geofenceId: id } });
      return tx.geofence.update({
        where: { id },
        data: { name: dto.name, latitude: dto.latitude, longitude: dto.longitude, radiusM: dto.radiusM, notifyOnEnter: dto.notifyOnEnter, notifyOnExit: dto.notifyOnExit },
        include: { devices: { select: { deviceId: true } } },
      });
    });
    await this.policies.bumpVersion([...affected]);
    await this.audit.record({ organizationId, actorType: 'USER', actorId: userId, action: 'geofence.updated', targetType: 'Geofence', targetId: id, ip });
    return this.view(g);
  }

  async remove(organizationId: string, id: string, userId: string, ip: string | null) {
    const existing = await this.prisma.geofence.findFirst({ where: { id, organizationId }, include: { devices: true } });
    if (!existing) throw new NotFoundException('Geofence not found');
    await this.prisma.geofence.delete({ where: { id } });
    await this.policies.bumpVersion(existing.devices.map((d) => d.deviceId));
    await this.audit.record({ organizationId, actorType: 'USER', actorId: userId, action: 'geofence.deleted', targetType: 'Geofence', targetId: id, ip });
  }
}

@ApiTags('geofences')
@AdminAuth()
@Controller('geofences')
export class GeofencesController {
  constructor(private readonly geofences: GeofencesService) {}

  @Get()
  list(@CurrentAdmin() a: AdminPrincipal) {
    return this.geofences.list(a.organizationId);
  }

  @Post()
  create(@CurrentAdmin() a: AdminPrincipal, @Body() dto: CreateGeofenceDto, @ClientIp() ip: string | null) {
    return this.geofences.create(a.organizationId, dto, a.userId, ip);
  }

  @Patch(':id')
  update(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateGeofenceDto, @ClientIp() ip: string | null) {
    return this.geofences.update(a.organizationId, id, dto, a.userId, ip);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) {
    await this.geofences.remove(a.organizationId, id, a.userId, ip);
  }
}
