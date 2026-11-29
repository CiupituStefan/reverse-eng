import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { CONSENT_SCOPES } from '../common/consent';

const ACTIVITY_TYPES = ['APP_USAGE', 'APP_INSTALLED', 'APP_REMOVED', 'SESSION', 'USB', 'PRINT', 'FILE', 'NETWORK', 'WEB_VISIT', 'BATTERY', 'GEOFENCE', 'POLICY_VIOLATION', 'AGENT'] as const;

export class ConsentDto {
  @IsString()
  @MaxLength(40)
  policyVersion: string;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  acceptedBy: string;

  @IsOptional()
  @IsDateString()
  acceptedAt?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(CONSENT_SCOPES.length)
  @IsIn(CONSENT_SCOPES, { each: true })
  scopes: string[];
}

export class EnrollDto {
  @IsString()
  @Matches(/^[A-Za-z2-9]{4}[- ]?[A-Za-z2-9]{4}$/, { message: 'pairingCode must look like XXXX-XXXX' })
  pairingCode: string;

  @IsIn(['ANDROID', 'IOS', 'WINDOWS'])
  platform: 'ANDROID' | 'IOS' | 'WINDOWS';

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  deviceName: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  model?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  osVersion?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  agentVersion?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  hardwareId?: string;

  @ValidateNested()
  @Type(() => ConsentDto)
  consent: ConsentDto;
}

export class BatteryDto {
  @IsNumber()
  @Min(0)
  @Max(1)
  level: number;

  @IsBoolean()
  charging: boolean;
}

export class PermissionDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name: string;

  @IsIn(['GRANTED', 'DENIED', 'NOT_REQUESTED', 'RESTRICTED', 'UNAVAILABLE'])
  state: 'GRANTED' | 'DENIED' | 'NOT_REQUESTED' | 'RESTRICTED' | 'UNAVAILABLE';
}

export class HeartbeatDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  agentVersion?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  osVersion?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => BatteryDto)
  battery?: BatteryDto | null;

  @IsOptional()
  @IsIn(['WIFI', 'CELLULAR', 'ETHERNET', 'OFFLINE', 'UNKNOWN'])
  network?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(64)
  @ValidateNested({ each: true })
  @Type(() => PermissionDto)
  permissions?: PermissionDto[];
}

export class EventDto {
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  clientEventId: string;

  @IsIn(ACTIVITY_TYPES)
  type: (typeof ACTIVITY_TYPES)[number];

  @IsDateString()
  occurredAt: string;

  @IsOptional()
  @IsDateString()
  endedAt?: string;

  @IsObject()
  data: Record<string, unknown>;
}

export class EventsBatchDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => EventDto)
  events: EventDto[];
}

export class LocationDto {
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  clientEventId: string;

  @IsLatitude()
  latitude: number;

  @IsLongitude()
  longitude: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100000)
  accuracyM?: number;

  @IsOptional()
  @IsNumber()
  @Min(-1000)
  @Max(20000)
  altitudeM?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(400)
  speedMps?: number;

  @IsDateString()
  recordedAt: string;

  @IsIn(['GPS', 'NETWORK', 'FUSED', 'MANUAL'])
  source: string;
}

export class LocationsBatchDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => LocationDto)
  locations: LocationDto[];
}

export class CommandResultDto {
  @IsIn(['SUCCEEDED', 'FAILED'])
  status: 'SUCCEEDED' | 'FAILED';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  message?: string;

  @IsOptional()
  @IsObject()
  data?: Record<string, unknown>;
}

export class ApplicationDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  packageName: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  appName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  version?: string;

  @IsOptional()
  @IsBoolean()
  isSystem?: boolean;
}

export class ApplicationsDto {
  @IsArray()
  @ArrayMaxSize(2000)
  @ValidateNested({ each: true })
  @Type(() => ApplicationDto)
  applications: ApplicationDto[];
}

export class PushTokenDto {
  @IsIn(['FCM', 'APNS'])
  provider: 'FCM' | 'APNS';

  @IsString()
  @MinLength(8)
  @MaxLength(4096)
  token: string;
}

export class ScreenshotMetaDto {
  @IsDateString()
  capturedAt: string;

  @IsOptional()
  @IsUUID()
  commandId?: string;
}
