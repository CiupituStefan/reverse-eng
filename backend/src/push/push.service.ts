import { Inject, Injectable, Logger } from '@nestjs/common';
import { createSign, KeyObject, createPrivateKey, sign as edSign } from 'crypto';
import * as http2 from 'http2';
import { APP_CONFIG, AppConfig } from '../common/config';
import { CryptoService } from '../common/crypto.service';
import { PrismaService } from '../common/prisma.service';

function b64url(input: Buffer | string) {
  return Buffer.from(input).toString('base64url');
}

/** RS256 JWT for Google OAuth service-account flow. */
export function buildGoogleAssertion(clientEmail: string, privateKeyPem: string, nowSec = Math.floor(Date.now() / 1000)) {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(
    JSON.stringify({
      iss: clientEmail,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${b64url(signer.sign(privateKeyPem))}`;
}

/** ES256 provider token for APNs (token-based auth). */
export function buildApnsJwt(teamId: string, keyId: string, privateKeyPem: string, nowSec = Math.floor(Date.now() / 1000)) {
  const header = b64url(JSON.stringify({ alg: 'ES256', kid: keyId }));
  const claims = b64url(JSON.stringify({ iss: teamId, iat: nowSec }));
  const key: KeyObject = createPrivateKey(privateKeyPem);
  const sig = edSign('sha256', Buffer.from(`${header}.${claims}`), { key, dsaEncoding: 'ieee-p1363' });
  return `${header}.${claims}.${b64url(sig)}`;
}

/**
 * Wakes device agents so they fetch pending commands. Payloads carry no monitored
 * data — only `{ type: "COMMANDS_PENDING" }`. Both providers are optional; without
 * them agents pick commands up on their next heartbeat.
 */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);
  private googleToken: { value: string; exp: number } | null = null;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {}

  get enabled() {
    return { fcm: !!this.config.fcm, apns: !!this.config.apns };
  }

  async wakeDevice(deviceId: string): Promise<'sent' | 'skipped' | 'failed'> {
    const d = await this.prisma.device.findUnique({ where: { id: deviceId }, select: { pushProvider: true, pushTokenEnc: true } });
    if (!d?.pushProvider || !d.pushTokenEnc) return 'skipped';
    const token = this.crypto.decrypt(d.pushTokenEnc);
    try {
      if (d.pushProvider === 'FCM' && this.config.fcm) return (await this.sendFcm(token)) ? 'sent' : 'failed';
      if (d.pushProvider === 'APNS' && this.config.apns) return (await this.sendApns(token)) ? 'sent' : 'failed';
      return 'skipped';
    } catch (e) {
      this.logger.warn(`Push to ${deviceId} failed: ${(e as Error).message}`);
      return 'failed';
    }
  }

  private async googleAccessToken(): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    if (this.googleToken && this.googleToken.exp - 60 > now) return this.googleToken.value;
    const fcm = this.config.fcm!;
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: buildGoogleAssertion(fcm.clientEmail, fcm.privateKey, now),
      }),
    });
    if (!res.ok) throw new Error(`Google OAuth ${res.status}`);
    const j = (await res.json()) as { access_token: string; expires_in: number };
    this.googleToken = { value: j.access_token, exp: now + j.expires_in };
    return j.access_token;
  }

  private async sendFcm(token: string): Promise<boolean> {
    const fcm = this.config.fcm!;
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${fcm.projectId}/messages:send`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await this.googleAccessToken()}`, 'content-type': 'application/json' },
      body: JSON.stringify({ message: { token, data: { type: 'COMMANDS_PENDING' }, android: { priority: 'HIGH' } } }),
    });
    return res.ok;
  }

  private sendApns(deviceToken: string): Promise<boolean> {
    const a = this.config.apns!;
    const host = a.production ? 'https://api.push.apple.com' : 'https://api.sandbox.push.apple.com';
    return new Promise((resolve, reject) => {
      const client = http2.connect(host);
      client.on('error', reject);
      const req = client.request({
        ':method': 'POST',
        ':path': `/3/device/${deviceToken}`,
        authorization: `bearer ${buildApnsJwt(a.teamId, a.keyId, a.privateKey)}`,
        'apns-topic': a.bundleId,
        'apns-push-type': 'background',
        'apns-priority': '5',
      });
      req.setEncoding('utf8');
      let status = 0;
      req.on('response', (h) => (status = Number(h[':status'])));
      req.on('end', () => {
        client.close();
        resolve(status === 200);
      });
      req.on('error', reject);
      req.end(JSON.stringify({ aps: { 'content-available': 1 }, type: 'COMMANDS_PENDING' }));
    });
  }
}
