import { Inject, Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt, timingSafeEqual } from 'crypto';
import { APP_CONFIG, AppConfig } from './config';

const PREFIX = 'enc:v1:';
/** Pairing-code alphabet without ambiguous characters (0/O, 1/I/L). */
const PAIRING_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/**
 * Application-layer encryption (AES-256-GCM) and token helpers.
 * Ciphertext format: "enc:v1:" + base64(iv[12] | tag[16] | ciphertext).
 */
@Injectable()
export class CryptoService {
  private readonly key: Buffer;

  constructor(@Inject(APP_CONFIG) config: Pick<AppConfig, 'dataEncryptionKey'>) {
    this.key = config.dataEncryptionKey;
  }

  encrypt(plain: string): string {
    return PREFIX + this.encryptBuffer(Buffer.from(plain, 'utf8')).toString('base64');
  }

  decrypt(value: string): string {
    if (!CryptoService.isEncrypted(value)) throw new Error('Value is not encrypted');
    return this.decryptBuffer(Buffer.from(value.slice(PREFIX.length), 'base64')).toString('utf8');
  }

  encryptBuffer(plain: Buffer): Buffer {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ct]);
  }

  decryptBuffer(blob: Buffer): Buffer {
    if (blob.length < 28) throw new Error('Ciphertext too short');
    const decipher = createDecipheriv('aes-256-gcm', this.key, blob.subarray(0, 12));
    decipher.setAuthTag(blob.subarray(12, 28));
    return Buffer.concat([decipher.update(blob.subarray(28)), decipher.final()]);
  }

  encryptNumber(n: number): string {
    return this.encrypt(String(n));
  }

  decryptNumber(v: string): number {
    return Number(this.decrypt(v));
  }

  static isEncrypted(v: unknown): v is string {
    return typeof v === 'string' && v.startsWith(PREFIX);
  }

  static sha256(value: string | Buffer): string {
    return createHash('sha256').update(value).digest('hex');
  }

  static randomToken(bytes = 48): string {
    return randomBytes(bytes).toString('base64url');
  }

  static safeEqual(a: string, b: string): boolean {
    const ab = Buffer.from(a);
    const bb = Buffer.from(b);
    return ab.length === bb.length && timingSafeEqual(ab, bb);
  }

  /** 8-character code, displayed as XXXX-XXXX. */
  static generatePairingCode(): string {
    let s = '';
    for (let i = 0; i < 8; i++) s += PAIRING_ALPHABET[randomInt(PAIRING_ALPHABET.length)];
    return `${s.slice(0, 4)}-${s.slice(4)}`;
  }

  static normalizePairingCode(code: string): string {
    return code.replace(/[\s-]/g, '').toUpperCase();
  }
}
