import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { AuditService } from './common/audit.service';
import { AdminGuard, DeviceGuard } from './common/auth.guards';
import { APP_CONFIG, AppConfig, loadConfig } from './common/config';
import { CryptoService } from './common/crypto.service';
import { PrismaService } from './common/prisma.service';
import { RedisService } from './common/redis.service';
import { StorageService } from './common/storage.service';
import { HybridThrottlerStorage } from './common/throttler-storage';
import { DashboardController, DashboardService, HealthController } from './dashboard/dashboard.controller';
import { DeviceController } from './device-api/device.controller';
import { DeviceService } from './device-api/device.service';
import { DevicesController } from './devices/devices.controller';
import { DevicesService } from './devices/devices.service';
import { GeofencesController, GeofencesService } from './geofences/geofences.controller';
import { JobsService } from './jobs/jobs.service';
import { NotificationsController } from './notifications/notifications.controller';
import { NotificationsService } from './notifications/notifications.service';
import { PolicyService } from './policies/policy.service';
import { PushService } from './push/push.service';
import { RealtimeGateway } from './realtime/realtime.gateway';

@Global()
@Module({
  providers: [
    { provide: APP_CONFIG, useFactory: () => loadConfig() },
    PrismaService,
    CryptoService,
    RedisService,
    AuditService,
    StorageService,
    HybridThrottlerStorage,
  ],
  exports: [APP_CONFIG, PrismaService, CryptoService, RedisService, AuditService, StorageService, HybridThrottlerStorage],
})
export class CoreModule {}

@Module({
  imports: [
    CoreModule,
    ScheduleModule.forRoot(),
    JwtModule.registerAsync({
      global: true,
      inject: [APP_CONFIG],
      useFactory: (c: AppConfig) => ({ secret: c.jwtSecret, signOptions: { algorithm: 'HS256', issuer: 'custos' }, verifyOptions: { issuer: 'custos' } }),
    }),
    ThrottlerModule.forRootAsync({
      inject: [HybridThrottlerStorage],
      useFactory: (storage: HybridThrottlerStorage) => ({
        throttlers: [{ name: 'default', ttl: 60_000, limit: Number(process.env.RATE_LIMIT_PER_MINUTE ?? 300) }],
        storage,
      }),
    }),
  ],
  controllers: [AuthController, DeviceController, DevicesController, GeofencesController, NotificationsController, DashboardController, HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    AdminGuard,
    DeviceGuard,
    AuthService,
    RealtimeGateway,
    NotificationsService,
    PushService,
    PolicyService,
    DeviceService,
    DevicesService,
    GeofencesService,
    DashboardService,
    JobsService,
  ],
})
export class AppModule {}
