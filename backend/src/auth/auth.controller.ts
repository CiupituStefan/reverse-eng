import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CookieOptions, Request, Response } from 'express';
import { ACCESS_COOKIE, AdminAuth, AdminPrincipal, ClientIp, CSRF_COOKIE, CurrentAdmin, REFRESH_COOKIE } from '../common/auth.guards';
import { APP_CONFIG, AppConfig } from '../common/config';
import { ChangePasswordDto, LoginDto, MfaCodeDto, MfaDisableDto, MfaVerifyDto, RefreshDto } from './auth.dto';
import { AuthService, IssuedTokens } from './auth.service';
import { strictLimit } from '../common/limits';

const AUTH_LIMIT = strictLimit();

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private ctx(req: Request) {
    return { ip: req.ip ?? null, userAgent: (req.headers['user-agent'] as string | undefined) ?? null };
  }

  private wantsTokens(req: Request) {
    return req.headers['x-client'] === 'api';
  }

  private setCookies(res: Response, t: IssuedTokens) {
    const base: CookieOptions = { secure: this.config.cookieSecure, sameSite: 'strict' };
    res.cookie(ACCESS_COOKIE, t.accessToken, { ...base, httpOnly: true, path: '/', maxAge: t.expiresIn * 1000 });
    res.cookie(REFRESH_COOKIE, t.refreshToken, { ...base, httpOnly: true, path: '/api/v1/auth', maxAge: this.config.refreshTokenTtlSec * 1000 });
    res.cookie(CSRF_COOKIE, t.csrfToken, { ...base, httpOnly: false, path: '/', maxAge: this.config.refreshTokenTtlSec * 1000 });
  }

  private clearCookies(res: Response) {
    res.clearCookie(ACCESS_COOKIE, { path: '/' });
    res.clearCookie(REFRESH_COOKIE, { path: '/api/v1/auth' });
    res.clearCookie(CSRF_COOKIE, { path: '/' });
  }

  private tokenBody(req: Request, t: IssuedTokens) {
    return this.wantsTokens(req) ? { accessToken: t.accessToken, refreshToken: t.refreshToken, expiresIn: t.expiresIn } : {};
  }

  @Post('login')
  @HttpCode(200)
  @Throttle(AUTH_LIMIT)
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const r = await this.auth.login(dto.email, dto.password, this.ctx(req));
    if (r.mfaRequired) return { mfaRequired: true, mfaToken: r.mfaToken };
    this.setCookies(res, r.tokens);
    return { mfaRequired: false, user: r.user, ...this.tokenBody(req, r.tokens) };
  }

  @Post('mfa/verify')
  @HttpCode(200)
  @Throttle(AUTH_LIMIT)
  async verify(@Body() dto: MfaVerifyDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const r = await this.auth.verifyMfa(dto.mfaToken, dto.code, this.ctx(req));
    this.setCookies(res, r.tokens);
    return { user: r.user, ...this.tokenBody(req, r.tokens) };
  }

  @Post('refresh')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async refresh(@Body() dto: RefreshDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = dto.refreshToken ?? (req as Request & { cookies?: Record<string, string> }).cookies?.[REFRESH_COOKIE];
    if (!token) throw new UnauthorizedException('No refresh token');
    try {
      const r = await this.auth.refresh(token, this.ctx(req));
      this.setCookies(res, r.tokens);
      return { user: r.user, ...this.tokenBody(req, r.tokens) };
    } catch (e) {
      this.clearCookies(res);
      throw e;
    }
  }

  @Post('logout')
  @HttpCode(204)
  @AdminAuth()
  async logout(@CurrentAdmin() a: AdminPrincipal, @ClientIp() ip: string | null, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(a.sessionId, a.userId, ip);
    this.clearCookies(res);
  }

  @Get('me')
  @AdminAuth()
  me(@CurrentAdmin() a: AdminPrincipal) {
    return this.auth.me(a.userId);
  }

  @Post('mfa/setup')
  @HttpCode(200)
  @AdminAuth()
  setupMfa(@CurrentAdmin() a: AdminPrincipal) {
    return this.auth.setupMfa(a.userId);
  }

  @Post('mfa/enable')
  @HttpCode(200)
  @AdminAuth()
  @Throttle(AUTH_LIMIT)
  enableMfa(@CurrentAdmin() a: AdminPrincipal, @Body() dto: MfaCodeDto, @ClientIp() ip: string | null) {
    return this.auth.enableMfa(a.userId, dto.code, ip);
  }

  @Post('mfa/disable')
  @HttpCode(200)
  @AdminAuth()
  @Throttle(AUTH_LIMIT)
  disableMfa(@CurrentAdmin() a: AdminPrincipal, @Body() dto: MfaDisableDto, @ClientIp() ip: string | null) {
    return this.auth.disableMfa(a.userId, dto.password, dto.code, ip);
  }

  @Post('password')
  @HttpCode(204)
  @AdminAuth()
  @Throttle(AUTH_LIMIT)
  async changePassword(@CurrentAdmin() a: AdminPrincipal, @Body() dto: ChangePasswordDto, @ClientIp() ip: string | null) {
    await this.auth.changePassword(a.userId, a.sessionId, dto.currentPassword, dto.newPassword, ip);
  }

  @Get('sessions')
  @AdminAuth()
  sessions(@CurrentAdmin() a: AdminPrincipal) {
    return this.auth.listSessions(a.userId, a.sessionId);
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  @AdminAuth()
  async revokeSession(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) {
    await this.auth.revokeSession(a.userId, id, ip);
  }
}
