import { Injectable, NotFoundException } from '@nestjs/common';
import * as fs from 'fs/promises';
import * as path from 'path';
import { getEnvConfig } from '../common/config/env';
import { CryptoService } from './crypto.service';

@Injectable()
export class StorageService {
  private readonly rootDir: string;

  constructor(private readonly cryptoService: CryptoService) {
    this.rootDir = getEnvConfig().privateStorageDir;
  }

  private resolveSafePath(storageKey: string): string {
    const normalized = storageKey.replace(/^\/+/, '');
    if (normalized.includes('..')) {
      throw new Error('Invalid storage key');
    }
    const target = path.resolve(this.rootDir, normalized);
    if (!target.startsWith(path.resolve(this.rootDir))) {
      throw new Error('Path traversal rejected');
    }
    return target;
  }

  async putEncryptedObject(
    storageKey: string,
    plaintext: Buffer,
  ): Promise<{
    storageKey: string;
    ivHex: string;
    authTagHex: string;
    sha256: string;
    byteSize: number;
  }> {
    const target = this.resolveSafePath(storageKey);
    await fs.mkdir(path.dirname(target), { recursive: true });
    const { ciphertext, ivHex, authTagHex } =
      this.cryptoService.encryptBuffer(plaintext);
    await fs.writeFile(target, ciphertext, { mode: 0o600 });
    return {
      storageKey,
      ivHex,
      authTagHex,
      sha256: this.cryptoService.sha256Buffer(plaintext),
      byteSize: plaintext.length,
    };
  }

  async getDecryptedObject(
    storageKey: string,
    ivHex: string,
    authTagHex: string,
  ): Promise<Buffer> {
    const target = this.resolveSafePath(storageKey);
    try {
      const ciphertext = await fs.readFile(target);
      return this.cryptoService.decryptBuffer(ciphertext, ivHex, authTagHex);
    } catch {
      throw new NotFoundException('Stored file is unavailable or deleted');
    }
  }

  async putPublicAssetObject(
    storageKey: string,
    content: Buffer,
  ): Promise<string> {
    const target = this.resolveSafePath(storageKey);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content, { mode: 0o600 });
    return storageKey;
  }

  async getPublicAssetObject(storageKey: string): Promise<Buffer> {
    const target = this.resolveSafePath(storageKey);
    try {
      return await fs.readFile(target);
    } catch {
      throw new NotFoundException('Asset not found');
    }
  }

  async deleteObject(storageKey: string): Promise<void> {
    const target = this.resolveSafePath(storageKey);
    try {
      const stat = await fs.stat(target);
      if (stat.isFile() && stat.size > 0) {
        // Overwrite with zeros before unlinking for sensitive Aadhaar/document cleanup
        await fs.writeFile(target, Buffer.alloc(Math.min(stat.size, 65536), 0));
      }
      await fs.unlink(target);
    } catch {
      // File may already be deleted
    }
  }
}
