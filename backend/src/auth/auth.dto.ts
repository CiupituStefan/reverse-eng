import { IsEmail, IsOptional, IsString, Length, Matches, MaxLength, MinLength } from 'class-validator';

export class LoginDto {
  @IsEmail()
  @MaxLength(254)
  email: string;

  @IsString()
  @MinLength(1)
  @MaxLength(256)
  password: string;
}

export class MfaVerifyDto {
  @IsString()
  @MaxLength(2048)
  mfaToken: string;

  /** 6-digit TOTP or a recovery code (xxxxx-xxxxx). */
  @IsString()
  @Length(6, 32)
  code: string;
}

export class MfaCodeDto {
  @IsString()
  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' })
  code: string;
}

export class MfaDisableDto {
  @IsString()
  @MaxLength(256)
  password: string;

  @IsString()
  @Length(6, 32)
  code: string;
}

export class ChangePasswordDto {
  @IsString()
  @MaxLength(256)
  currentPassword: string;

  @IsString()
  @MinLength(12, { message: 'newPassword must be at least 12 characters' })
  @MaxLength(256)
  newPassword: string;
}

export class RefreshDto {
  @IsOptional()
  @IsString()
  @MaxLength(512)
  refreshToken?: string;
}
