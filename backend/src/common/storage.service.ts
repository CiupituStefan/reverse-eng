import { Inject, Injectable } from '@nestjs/common';
import { promises as fs } from 'fs';
import * as path from 'path';
import { APP_CONFIG, AppConfig } from './config';
import { CryptoService } from './crypto.service';

/** Local, encrypted blob storage (screenshots). Keeps all files under STORAGE_DIR. */
@Injectable()
export class StorageService {
  private readonly root: string;

  constructor(
    @Inject(APP_CONFIG) config: AppConfig,
    private readonly crypto: CryptoService,
  ) {
    this.root = path.resolve(config.storageDir);
  }

  private resolve(key: string): string {
    if (!/^[a-z0-9/-]+\.bin$/i.test(key) || key.includes('..')) throw new Error('Invalid storage key');
    const full = path.resolve(this.root, key);
    if (!full.startsWith(this.root + path.sep)) throw new Error('Storage key escapes root');
    return full;
  }

  async put(key: string, plain: Buffer): Promise<void> {
    const full = this.resolve(key);
    await fs.mkdir(path.dirname(full), { recursive: true, mode: 0o700 });
    await fs.writeFile(full, this.crypto.encryptBuffer(plain), { mode: 0o600 });
  }

  async get(key: string): Promise<Buffer> {
    return this.crypto.decryptBuffer(await fs.readFile(this.resolve(key)));
  }

  async delete(key: string): Promise<void> {
    await fs.rm(this.resolve(key), { force: true });
  }

  async deletePrefix(prefix: string): Promise<void> {
    if (!/^[a-z0-9/-]+$/i.test(prefix) || prefix.includes('..')) throw new Error('Invalid prefix');
    const full = path.resolve(this.root, prefix);
    if (!full.startsWith(this.root + path.sep)) throw new Error('Prefix escapes root');
    await fs.rm(full, { recursive: true, force: true });
  }
}
