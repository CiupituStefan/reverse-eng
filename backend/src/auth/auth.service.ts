import { BadRequestException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { User } from '@prisma/client';
import * as argon2 from 'argon2';
import { authenticator } from 'otplib';
import { randomBytes } from 'crypto';
import { AuditService } from '../common/audit.service';
import { AccessTokenPayload } from '../common/auth.guards';
import { APP_CONFIG, AppConfig } from '../common/config';
import { CryptoService } from '../common/crypto.service';
import { PrismaService } from '../common/prisma.service';

authenticator.options = { window: 1, step: 30, digits: 6 };

export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MS = 15 * 60 * 1000;

const ARGON_OPTS = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

// A real hash used to equalise timing when the e-mail does not exist.
let dummyHash: Promise<string> | null = null;

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  csrfToken: string;
  expiresIn: number;
  sessionId: string;
}

export interface SessionContext {
  ip: string | null;
  userAgent: string | null;
}

export function publicUser(u: User) {
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    role: u.role,
    mfaEnabled: u.mfaEnabled,
    lastLoginAt: u.lastLoginAt,
  };
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  static hashPassword(password: string): Promise<string> {
    return argon2.hash(password, { ...ARGON_OPTS, raw: false });
  }

  /** Step 1 of login. Returns either issued tokens or an MFA challenge token. */
  async login(email: string, password: string, ctx: SessionContext) {
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    if (!user) {
      dummyHash ??= AuthService.hashPassword('timing-equaliser-' + randomBytes(8).toString('hex'));
      await argon2.verify(await dummyHash, password).catch(() => false);
      await this.audit.record({ actorType: 'SYSTEM', action: 'auth.login_failed', ip: ctx.ip, metadata: { reason: 'unknown_email' } });
      throw new UnauthorizedException('Invalid email or password');
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      await this.audit.record({ organizationId: user.organizationId, actorType: 'USER', actorId: user.id, action: 'auth.login_locked', ip: ctx.ip });
      throw new UnauthorizedException('Account temporarily locked after repeated failures. Try again later.');
    }
    const ok = await argon2.verify(user.passwordHash, password).catch(() => false);
    if (!ok) {
      const failed = user.failedLogins + 1;
      const lock = failed >= MAX_FAILED_LOGINS;
      await this.prisma.user.update({
        where: { id: user.id },
        data: { failedLogins: lock ? 0 : failed, lockedUntil: lock ? new Date(Date.now() + LOCKOUT_MS) : user.lockedUntil },
      });
      await this.audit.record({
        organizationId: user.organizationId,
        actorType: 'USER',
        actorId: user.id,
        action: lock ? 'auth.account_locked' : 'auth.login_failed',
        ip: ctx.ip,
      });
      if (lock) await this.securityNotification(user, 'Cont blocat temporar', `Prea multe încercări eșuate de autentificare (IP ${ctx.ip ?? 'necunoscut'}).`);
      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.mfaEnabled) {
      const mfaToken = await this.jwt.signAsync({ sub: user.id, typ: 'mfa' }, { expiresIn: 300 });
      return { mfaRequired: true as const, mfaToken };
    }
    const tokens = await this.completeLogin(user, ctx);
    return { mfaRequired: false as const, user: publicUser(user), tokens };
  }

  async verifyMfa(mfaToken: string, code: string, ctx: SessionContext) {
    let payload: { sub: string; typ: string };
    try {
      payload = await this.jwt.verifyAsync(mfaToken, { algorithms: ['HS256'] });
    } catch {
      throw new UnauthorizedException('MFA challenge expired, log in again');
    }
    if (payload.typ !== 'mfa') throw new UnauthorizedException('Invalid MFA token');
    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || !user.mfaEnabled || !user.mfaSecretEnc) throw new UnauthorizedException('MFA not enabled');
    if (user.lockedUntil && user.lockedUntil > new Date()) throw new UnauthorizedException('Account temporarily locked');

    const valid = (await this.checkTotp(user, code)) || (await this.consumeRecoveryCode(user.id, code));
    if (!valid) {
      const failed = user.failedLogins + 1;
      const lock = failed >= MAX_FAILED_LOGINS;
      await this.prisma.user.update({
        where: { id: user.id },
        data: { failedLogins: lock ? 0 : failed, lockedUntil: lock ? new Date(Date.now() + LOCKOUT_MS) : null },
      });
      await this.audit.record({ organizationId: user.organizationId, actorType: 'USER', actorId: user.id, action: 'auth.mfa_failed', ip: ctx.ip });
      throw new UnauthorizedException('Invalid verification code');
    }
    const tokens = await this.completeLogin(user, ctx);
    return { user: publicUser(user), tokens };
  }

  private async checkTotp(user: User, code: string): Promise<boolean> {
    if (!/^\d{6}$/.test(code) || !user.mfaSecretEnc) return false;
    return authenticator.check(code, this.crypto.decrypt(user.mfaSecretEnc));
  }

  private async consumeRecoveryCode(userId: string, code: string): Promise<boolean> {
    const hash = CryptoService.sha256(code.trim().toLowerCase());
    const res = await this.prisma.recoveryCode.updateMany({ where: { userId, codeHash: hash, usedAt: null }, data: { usedAt: new Date() } });
    return res.count === 1;
  }

  private async completeLogin(user: User, ctx: SessionContext): Promise<IssuedTokens> {
    await this.prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
    const tokens = await this.createSession(user, ctx);
    await this.audit.record({ organizationId: user.organizationId, actorType: 'USER', actorId: user.id, action: 'auth.login', ip: ctx.ip, metadata: { sessionId: tokens.sessionId } });
    return tokens;
  }

  private async createSession(user: User, ctx: SessionContext): Promise<IssuedTokens> {
    const refreshToken = CryptoService.randomToken(48);
    const session = await this.prisma.session.create({
      data: {
        userId: user.id,
        refreshTokenHash: CryptoService.sha256(refreshToken),
        ip: ctx.ip,
        userAgent: ctx.userAgent?.slice(0, 400) ?? null,
        expiresAt: new Date(Date.now() + this.config.refreshTokenTtlSec * 1000),
      },
    });
    return this.issue(user, session.id, refreshToken);
  }

  private async issue(user: User, sessionId: string, refreshToken: string): Promise<IssuedTokens> {
    const payload: AccessTokenPayload = { sub: user.id, sid: sessionId, org: user.organizationId, role: user.role, typ: 'access' };
    const accessToken = await this.jwt.signAsync(payload, { expiresIn: this.config.accessTokenTtlSec });
    return { accessToken, refreshToken, csrfToken: CryptoService.randomToken(24), expiresIn: this.config.accessTokenTtlSec, sessionId };
  }

  /** Rotating refresh: the old token becomes useless; reuse of a rotated token revokes the session. */
  async refresh(refreshToken: string, ctx: SessionContext) {
    const hash = CryptoService.sha256(refreshToken);
    const session = await this.prisma.session.findUnique({ where: { refreshTokenHash: hash }, include: { user: true } });
    if (!session || session.revokedAt || session.expiresAt < new Date()) throw new UnauthorizedException('Session expired, log in again');

    const next = CryptoService.randomToken(48);
    // Conditional update guards against two concurrent refreshes with the same token.
    const updated = await this.prisma.session.updateMany({
      where: { id: session.id, refreshTokenHash: hash, revokedAt: null },
      data: { refreshTokenHash: CryptoService.sha256(next), lastUsedAt: new Date(), ip: ctx.ip ?? session.ip },
    });
    if (updated.count !== 1) throw new UnauthorizedException('Session expired, log in again');
    const tokens = await this.issue(session.user, session.id, next);
    return { user: publicUser(session.user), tokens };
  }

  async logout(sessionId: string, userId: string, ip: string | null) {
    await this.prisma.session.updateMany({ where: { id: sessionId, userId, revokedAt: null }, data: { revokedAt: new Date() } });
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { organizationId: true } });
    await this.audit.record({ organizationId: u?.organizationId, actorType: 'USER', actorId: userId, action: 'auth.logout', ip });
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    return publicUser(user);
  }

  async setupMfa(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.mfaEnabled) throw new BadRequestException('MFA is already enabled');
    const secret = authenticator.generateSecret(20);
    await this.prisma.user.update({ where: { id: userId }, data: { mfaSecretEnc: this.crypto.encrypt(secret) } });
    return { secret, otpauthUrl: authenticator.keyuri(user.email, 'Custos', secret) };
  }

  async enableMfa(userId: string, code: string, ip: string | null) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.mfaEnabled) throw new BadRequestException('MFA is already enabled');
    if (!user.mfaSecretEnc) throw new BadRequestException('Call /auth/mfa/setup first');
    if (!(await this.checkTotp(user, code))) throw new BadRequestException('Invalid verification code');

    const recoveryCodes = Array.from({ length: 10 }, () => {
      const r = randomBytes(6).toString('hex'); // 12 hex chars
      return `${r.slice(0, 6)}-${r.slice(6)}`;
    });
    await this.prisma.$transaction([
      this.prisma.recoveryCode.deleteMany({ where: { userId } }),
      this.prisma.recoveryCode.createMany({ data: recoveryCodes.map((c) => ({ userId, codeHash: CryptoService.sha256(c) })) }),
      this.prisma.user.update({ where: { id: userId }, data: { mfaEnabled: true } }),
    ]);
    await this.audit.record({ organizationId: user.organizationId, actorType: 'USER', actorId: userId, action: 'auth.mfa_enabled', ip });
    return { mfaEnabled: true, recoveryCodes };
  }

  async disableMfa(userId: string, password: string, code: string, ip: string | null) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.mfaEnabled) throw new BadRequestException('MFA is not enabled');
    const ok = await argon2.verify(user.passwordHash, password).catch(() => false);
    if (!ok || !((await this.checkTotp(user, code)) || (await this.consumeRecoveryCode(userId, code)))) {
      throw new UnauthorizedException('Invalid password or code');
    }
    await this.prisma.$transaction([
      this.prisma.recoveryCode.deleteMany({ where: { userId } }),
      this.prisma.user.update({ where: { id: userId }, data: { mfaEnabled: false, mfaSecretEnc: null } }),
    ]);
    await this.audit.record({ organizationId: user.organizationId, actorType: 'USER', actorId: userId, action: 'auth.mfa_disabled', ip });
    await this.securityNotification(user, '2FA dezactivat', 'Autentificarea în doi pași a fost dezactivată pentru contul tău.');
    return { mfaEnabled: false };
  }

  async changePassword(userId: string, sessionId: string, current: string, next: string, ip: string | null) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const ok = await argon2.verify(user.passwordHash, current).catch(() => false);
    if (!ok) throw new UnauthorizedException('Current password is incorrect');
    if (current === next) throw new BadRequestException('New password must differ from the current one');
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { passwordHash: await AuthService.hashPassword(next), passwordChangedAt: new Date() } }),
      this.prisma.session.updateMany({ where: { userId, id: { not: sessionId }, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await this.audit.record({ organizationId: user.organizationId, actorType: 'USER', actorId: userId, action: 'auth.password_changed', ip });
  }

  async listSessions(userId: string, currentSessionId: string) {
    const rows = await this.prisma.session.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { lastUsedAt: 'desc' },
    });
    return rows.map((s) => ({ id: s.id, userAgent: s.userAgent, ip: s.ip, createdAt: s.createdAt, lastUsedAt: s.lastUsedAt, current: s.id === currentSessionId }));
  }

  async revokeSession(userId: string, sessionId: string, ip: string | null) {
    const res = await this.prisma.session.updateMany({ where: { id: sessionId, userId, revokedAt: null }, data: { revokedAt: new Date() } });
    if (res.count === 0) throw new BadRequestException('Session not found');
    await this.audit.record({ actorType: 'USER', actorId: userId, action: 'auth.session_revoked', targetType: 'Session', targetId: sessionId, ip });
  }

  private async securityNotification(user: User, title: string, body: string) {
    await this.prisma.notification.create({ data: { userId: user.id, type: 'SECURITY', severity: 'WARNING', title, body } }).catch(() => undefined);
  }
}
