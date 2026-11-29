import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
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

export class CreatePairingCodeDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  label?: string;

  @IsOptional()
  @IsIn(['ANDROID', 'IOS', 'WINDOWS'])
  platform?: 'ANDROID' | 'IOS' | 'WINDOWS';
}

export class UpdateDeviceDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class CreateCommandDto {
  @IsIn(['SYNC_NOW', 'LOCATE_NOW', 'CAPTURE_SCREENSHOT', 'REFRESH_POLICY', 'SHOW_MESSAGE'])
  type: 'SYNC_NOW' | 'LOCATE_NOW' | 'CAPTURE_SCREENSHOT' | 'REFRESH_POLICY' | 'SHOW_MESSAGE';

  @IsOptional()
  @IsObject()
  payload?: Record<string, unknown>;
}

export class AppLimitDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  packageName: string;

  @IsInt()
  @Min(1)
  @Max(1440)
  dailyMinutes: number;
}

export class DowntimeDto {
  @IsBoolean()
  enabled: boolean;

  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  start: string;

  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  end: string;

  @IsString()
  @MaxLength(64)
  timezone: string;
}

export class UpdatePolicyDto {
  @IsOptional()
  @IsInt()
  @Min(60)
  @Max(86400)
  heartbeatIntervalSec?: number;

  @IsOptional()
  @IsInt()
  @Min(60)
  @Max(86400)
  locationIntervalSec?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => AppLimitDto)
  appLimits?: AppLimitDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  @MaxLength(255, { each: true })
  blockedApps?: string[];

  @IsOptional()
  @ValidateNested()
  @Type(() => DowntimeDto)
  downtime?: DowntimeDto | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(1024, { each: true })
  watchedFolders?: string[];

  @IsOptional()
  @IsBoolean()
  screenshotOnDemand?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('4', { each: true })
  geofenceIds?: string[];
}
