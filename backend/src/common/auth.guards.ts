import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  GoneException,
  Injectable,
  UnauthorizedException,
  UseGuards,
  applyDecorators,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Platform, Role } from '@prisma/client';
import { Request } from 'express';
import { CryptoService } from './crypto.service';
import { PrismaService } from './prisma.service';

export const ACCESS_COOKIE = 'custos_at';
export const REFRESH_COOKIE = 'custos_rt';
export const CSRF_COOKIE = 'custos_csrf';

export interface AdminPrincipal {
  kind: 'admin';
  userId: string;
  sessionId: string;
  organizationId: string;
  role: Role;
  viaCookie: boolean;
}

export interface DevicePrincipal {
  kind: 'device';
  deviceId: string;
  organizationId: string;
  platform: Platform;
  consentedScopes: string[];
}

export interface AccessTokenPayload {
  sub: string;
  sid: string;
  org: string;
  role: Role;
  typ: 'access';
}

type AuthedRequest = Request & { principal?: AdminPrincipal | DevicePrincipal };

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function extractAccessToken(req: Request): { token: string; viaCookie: boolean } | null {
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) return { token: h.slice(7).trim(), viaCookie: false };
  const c = (req as Request & { cookies?: Record<string, string> }).cookies?.[ACCESS_COOKIE];
  return c ? { token: c, viaCookie: true } : null;
}

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const found = extractAccessToken(req);
    if (!found) throw new UnauthorizedException('Authentication required');

    let payload: AccessTokenPayload;
    try {
      payload = await this.jwt.verifyAsync<AccessTokenPayload>(found.token, { algorithms: ['HS256'] });
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }
    if (payload.typ !== 'access') throw new UnauthorizedException('Invalid token type');

    // CSRF double-submit for cookie-authenticated, state-changing requests.
    if (found.viaCookie && !SAFE_METHODS.has(req.method)) {
      const header = req.headers['x-csrf-token'];
      const cookie = (req as Request & { cookies?: Record<string, string> }).cookies?.[CSRF_COOKIE];
      if (typeof header !== 'string' || !cookie || !CryptoService.safeEqual(header, cookie)) {
        throw new ForbiddenException('CSRF token missing or invalid');
      }
    }

    // The session must still be live (logout / password change revoke it immediately).
    const session = await this.prisma.session.findUnique({
      where: { id: payload.sid },
      select: { revokedAt: true, expiresAt: true, userId: true },
    });
    if (!session || session.revokedAt || session.expiresAt < new Date() || session.userId !== payload.sub) {
      throw new UnauthorizedException('Session is no longer valid');
    }

    if (payload.role === Role.VIEWER && !SAFE_METHODS.has(req.method)) {
      throw new ForbiddenException('Read-only role');
    }

    req.principal = {
      kind: 'admin',
      userId: payload.sub,
      sessionId: payload.sid,
      organizationId: payload.org,
      role: payload.role,
      viaCookie: found.viaCookie,
    };
    return true;
  }
}

@Injectable()
export class DeviceGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const h = req.headers.authorization;
    if (!h?.startsWith('Device ')) throw new UnauthorizedException('Device token required');
    const hash = CryptoService.sha256(h.slice(7).trim());

    const device = await this.prisma.device.findUnique({
      where: { tokenHash: hash },
      select: {
        id: true,
        organizationId: true,
        platform: true,
        status: true,
        consents: { where: { supersededAt: null }, orderBy: { createdAt: 'desc' }, take: 1, select: { scopes: true } },
      },
    });
    if (!device) {
      const revoked = await this.prisma.revokedDeviceToken.findUnique({ where: { tokenHash: hash } });
      if (revoked) throw new GoneException('Device has been removed');
      throw new UnauthorizedException('Unknown device token');
    }
    if (device.status === 'REVOKED') throw new GoneException('Device has been revoked');

    req.principal = {
      kind: 'device',
      deviceId: device.id,
      organizationId: device.organizationId,
      platform: device.platform,
      consentedScopes: device.consents[0]?.scopes ?? [],
    };
    return true;
  }
}

export const AdminAuth = () => applyDecorators(UseGuards(AdminGuard));
export const DeviceAuth = () => applyDecorators(UseGuards(DeviceGuard));

export const CurrentAdmin = createParamDecorator((_: unknown, ctx: ExecutionContext): AdminPrincipal => {
  const p = ctx.switchToHttp().getRequest<AuthedRequest>().principal;
  if (!p || p.kind !== 'admin') throw new UnauthorizedException();
  return p;
});

export const CurrentDevice = createParamDecorator((_: unknown, ctx: ExecutionContext): DevicePrincipal => {
  const p = ctx.switchToHttp().getRequest<AuthedRequest>().principal;
  if (!p || p.kind !== 'device') throw new UnauthorizedException();
  return p;
});

export const ClientIp = createParamDecorator((_: unknown, ctx: ExecutionContext): string | null => {
  const req = ctx.switchToHttp().getRequest<Request>();
  return req.ip ?? null;
});
