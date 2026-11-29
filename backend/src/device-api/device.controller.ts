import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ClientIp, CurrentDevice, DeviceAuth, DevicePrincipal } from '../common/auth.guards';
import { ApplicationsDto, CommandResultDto, ConsentDto, EnrollDto, EventsBatchDto, HeartbeatDto, LocationsBatchDto, PushTokenDto, ScreenshotMetaDto } from './device.dto';
import { DeviceService } from './device.service';
import { policyText } from './policy-text';
import { strictLimit } from '../common/limits';

/** Endpoints called by the Android, iOS and Windows agents (API §3). */
@ApiTags('device')
@Controller('device')
export class DeviceController {
  constructor(private readonly devices: DeviceService) {}

  @Get('policy-text')
  policyText(@Query('lang') lang?: string) {
    return policyText(lang);
  }

  @Post('enroll')
  @Throttle(strictLimit())
  enroll(@Body() dto: EnrollDto, @ClientIp() ip: string | null) {
    return this.devices.enroll(dto, ip);
  }

  @Post('heartbeat')
  @HttpCode(200)
  @DeviceAuth()
  heartbeat(@CurrentDevice() d: DevicePrincipal, @Body() dto: HeartbeatDto) {
    return this.devices.heartbeat(d, dto);
  }

  @Post('events')
  @HttpCode(202)
  @DeviceAuth()
  events(@CurrentDevice() d: DevicePrincipal, @Body() dto: EventsBatchDto) {
    return this.devices.ingestEvents(d, dto);
  }

  @Post('locations')
  @HttpCode(202)
  @DeviceAuth()
  locations(@CurrentDevice() d: DevicePrincipal, @Body() dto: LocationsBatchDto) {
    return this.devices.ingestLocations(d, dto);
  }

  @Get('policy')
  @DeviceAuth()
  policy(@CurrentDevice() d: DevicePrincipal) {
    return this.devices.policy(d);
  }

  @Get('commands')
  @DeviceAuth()
  commands(@CurrentDevice() d: DevicePrincipal) {
    return this.devices.pullCommands(d);
  }

  @Post('commands/:id/result')
  @HttpCode(200)
  @DeviceAuth()
  commandResult(@CurrentDevice() d: DevicePrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CommandResultDto) {
    return this.devices.commandResult(d, id, dto);
  }

  @Post('screenshots')
  @DeviceAuth()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 * 1024 * 1024 + 1, files: 1 } }))
  screenshot(@CurrentDevice() d: DevicePrincipal, @UploadedFile() file: Express.Multer.File | undefined, @Body() meta: ScreenshotMetaDto) {
    return this.devices.saveScreenshot(d, file, meta.capturedAt, meta.commandId);
  }

  @Put('applications')
  @DeviceAuth()
  applications(@CurrentDevice() d: DevicePrincipal, @Body() dto: ApplicationsDto) {
    return this.devices.replaceApplications(d, dto);
  }

  @Post('push-token')
  @HttpCode(200)
  @DeviceAuth()
  pushToken(@CurrentDevice() d: DevicePrincipal, @Body() dto: PushTokenDto) {
    return this.devices.setPushToken(d, dto);
  }

  @Put('consent')
  @DeviceAuth()
  consent(@CurrentDevice() d: DevicePrincipal, @Body() dto: ConsentDto, @ClientIp() ip: string | null) {
    return this.devices.updateConsent(d, dto, ip);
  }

  @Delete()
  @HttpCode(204)
  @DeviceAuth()
  async unenroll(@CurrentDevice() d: DevicePrincipal, @ClientIp() ip: string | null) {
    await this.devices.selfUnenroll(d, ip);
  }
}
