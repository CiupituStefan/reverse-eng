import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ActivityType } from '@prisma/client';
import { Response } from 'express';
import { AdminAuth, AdminPrincipal, ClientIp, CurrentAdmin } from '../common/auth.guards';
import { parseCursor, parseDate, parseEnum, parseLimit, range } from '../common/query';
import { PolicyService } from '../policies/policy.service';
import { CreateCommandDto, CreatePairingCodeDto, UpdateDeviceDto, UpdatePolicyDto } from './devices.dto';
import { DevicesService } from './devices.service';

const ACTIVITY_TYPES = Object.values(ActivityType);

@ApiTags('devices')
@AdminAuth()
@Controller()
export class DevicesController {
  constructor(
    private readonly devices: DevicesService,
    private readonly policies: PolicyService,
  ) {}

  @Post('pairing-codes')
  pairingCode(@CurrentAdmin() a: AdminPrincipal, @Body() dto: CreatePairingCodeDto, @ClientIp() ip: string | null) {
    return this.devices.createPairingCode(a.organizationId, a.userId, dto.label, dto.platform, ip);
  }

  @Get('devices')
  list(@CurrentAdmin() a: AdminPrincipal, @Query('status') status?: string, @Query('platform') platform?: string) {
    return this.devices.list(a.organizationId, { status, platform });
  }

  @Get('devices/:id')
  get(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.devices.get(a.organizationId, id);
  }

  @Patch('devices/:id')
  update(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDeviceDto, @ClientIp() ip: string | null) {
    return this.devices.update(a.organizationId, id, dto, a.userId, ip);
  }

  @Post('devices/:id/revoke')
  @HttpCode(200)
  revoke(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) {
    return this.devices.revoke(a.organizationId, id, a.userId, ip);
  }

  @Delete('devices/:id')
  remove(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @Query('purge') purge: string | undefined, @ClientIp() ip: string | null) {
    return this.devices.remove(a.organizationId, id, purge !== 'false', a.userId, ip);
  }

  @Get('devices/:id/export')
  async export(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null, @Res({ passthrough: true }) res: Response) {
    const data = await this.devices.export(a.organizationId, id, a.userId, ip);
    res.setHeader('Content-Disposition', `attachment; filename="custos-device-${id}.json"`);
    return data;
  }

  @Get('devices/:id/activity')
  activity(
    @CurrentAdmin() a: AdminPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('type') type?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
  ) {
    return this.devices.activity(a.organizationId, id, {
      type: parseEnum(type, ACTIVITY_TYPES, 'type'),
      from: parseDate(from, 'from'),
      to: parseDate(to, 'to'),
      limit: parseLimit(limit, 100, 500),
      cursor: parseCursor(cursor),
    });
  }

  @Get('devices/:id/usage')
  usage(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @Query('from') from?: string, @Query('to') to?: string) {
    const r = range(from, to, 7);
    return this.devices.usage(a.organizationId, id, r.from, r.to);
  }

  @Get('devices/:id/locations')
  locations(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @Query('from') from?: string, @Query('to') to?: string, @Query('limit') limit?: string) {
    return this.devices.locations(a.organizationId, id, parseDate(from, 'from'), parseDate(to, 'to'), parseLimit(limit, 1000, 5000));
  }

  @Get('devices/:id/applications')
  applications(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.devices.applications(a.organizationId, id);
  }

  @Get('devices/:id/screenshots')
  screenshots(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.devices.screenshots(a.organizationId, id);
  }

  @Get('screenshots/:id/image')
  async screenshotImage(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null, @Res({ passthrough: true }) res: Response) {
    const img = await this.devices.screenshotImage(a.organizationId, id, a.userId, ip);
    res.setHeader('Content-Type', img.mimeType);
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(img.data);
  }

  @Post('devices/:id/commands')
  command(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateCommandDto, @ClientIp() ip: string | null) {
    return this.devices.createCommand(a.organizationId, id, dto, a.userId, ip);
  }

  @Get('devices/:id/commands')
  commands(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.devices.commands(a.organizationId, id);
  }

  @Get('devices/:id/policy')
  policy(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.policies.adminView(a.organizationId, id);
  }

  @Put('devices/:id/policy')
  async updatePolicy(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePolicyDto, @ClientIp() ip: string | null) {
    const p = await this.policies.update(a.organizationId, id, dto);
    await this.devices.enqueuePolicyRefresh(id, a.organizationId, a.userId, ip, Object.keys(dto));
    return p;
  }
}
