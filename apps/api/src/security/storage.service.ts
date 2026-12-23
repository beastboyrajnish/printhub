import {
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import * as fs from 'fs/promises';
import * as path from 'path';
import { getEnvConfig, StorageDriver } from '../common/config/env';
import { DatabaseService } from '../database/database.service';
import { CryptoService } from './crypto.service';

export type StorageObjectKind = 'private_encrypted' | 'public_asset';

/**
 * Unified storage service supporting local disk ('local'), PostgreSQL BYTEA
 * persistence ('database'), and Supabase Storage REST ('supabase').
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly driver: StorageDriver;
  private readonly rootDir: string;
  private readonly supabaseUrl?: string;
  private readonly supabaseServiceRoleKey?: string;
  private readonly supabaseBucket: string;
  private dbTableEnsured = false;

  constructor(
    private readonly cryptoService: CryptoService,
    @Optional() private readonly db?: DatabaseService,
  ) {
    const env = getEnvConfig();
    this.driver = env.storageDriver;
    this.rootDir = env.privateStorageDir;
    this.supabaseUrl = env.supabaseUrl;
    this.supabaseServiceRoleKey = env.supabaseServiceRoleKey;
    this.supabaseBucket = env.supabaseStorageBucket;

    if (this.driver === 'database' && !this.db) {
      throw new Error(
        'STORAGE_DRIVER=database requires DatabaseService to be available.',
      );
    }
    if (
      this.driver === 'supabase' &&
      (!this.supabaseUrl || !this.supabaseServiceRoleKey)
    ) {
      throw new Error(
        'STORAGE_DRIVER=supabase requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.',
      );
    }
  }

  getDriverName(): StorageDriver {
    return this.driver;
  }

  private normalizeStorageKey(storageKey: string): string {
    const normalized = storageKey.replace(/^\/+/, '').replace(/\\/g, '/');
    if (!normalized || normalized.includes('..') || normalized.includes('\0')) {
      throw new Error('Invalid storage key');
    }
    return normalized;
  }

  private resolveSafePath(storageKey: string): string {
    const normalized = this.normalizeStorageKey(storageKey);
    const rootResolved = path.resolve(this.rootDir);
    const target = path.resolve(rootResolved, normalized);
    if (
      target !== rootResolved &&
      !target.startsWith(`${rootResolved}${path.sep}`)
    ) {
      throw new Error('Path traversal rejected');
    }
    return target;
  }

  private async ensureDatabaseTable(): Promise<void> {
    if (this.dbTableEnsured || !this.db) return;
    await this.db.query(`
      CREATE TABLE IF NOT EXISTS storage_objects (
        storage_key TEXT PRIMARY KEY,
        kind VARCHAR(32) NOT NULL CHECK (kind IN ('private_encrypted', 'public_asset')),
        content BYTEA NOT NULL,
        byte_size INTEGER NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    this.dbTableEnsured = true;
  }

  private getSupabaseObjectUrl(key: string): string {
    const encodedPath = key
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    return `${this.supabaseUrl}/storage/v1/object/${encodeURIComponent(this.supabaseBucket)}/${encodedPath}`;
  }

  private async putRawObject(
    storageKey: string,
    payload: Buffer,
    kind: StorageObjectKind,
    driverOverride?: StorageDriver,
  ): Promise<string> {
    const normalizedKey = this.normalizeStorageKey(storageKey);
    const driver = driverOverride ?? this.driver;

    if (driver === 'database') {
      if (!this.db) {
        throw new Error('DatabaseService is unavailable for database storage');
      }
      await this.ensureDatabaseTable();
      await this.db.query(
        `INSERT INTO storage_objects (storage_key, kind, content, byte_size, updated_at)
         VALUES ($1, $2, $3, $4, NOW())
         ON CONFLICT (storage_key) DO UPDATE
           SET kind = EXCLUDED.kind,
               content = EXCLUDED.content,
               byte_size = EXCLUDED.byte_size,
               updated_at = NOW()`,
        [normalizedKey, kind, payload, payload.length],
      );
      return normalizedKey;
    }

    if (driver === 'supabase') {
      const contentType =
        kind === 'public_asset' && normalizedKey.endsWith('.png')
          ? 'image/png'
          : kind === 'public_asset' &&
              (normalizedKey.endsWith('.jpg') ||
                normalizedKey.endsWith('.jpeg'))
            ? 'image/jpeg'
            : 'application/octet-stream';

      const res = await fetch(this.getSupabaseObjectUrl(normalizedKey), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.supabaseServiceRoleKey}`,
          apikey: this.supabaseServiceRoleKey!,
          'Content-Type': contentType,
          'x-upsert': 'true',
        },
        body: new Uint8Array(payload),
      });
      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        this.logger.error(
          `Supabase Storage upload failed (${res.status}) for ${normalizedKey}: ${bodyText}`,
        );
        throw new Error(`Supabase Storage upload failed (${res.status})`);
      }
      return normalizedKey;
    }

    const target = this.resolveSafePath(normalizedKey);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, payload, { mode: 0o600 });
    return normalizedKey;
  }

  private async getRawObject(
    storageKey: string,
    driverOverride?: StorageDriver,
  ): Promise<Buffer> {
    const normalizedKey = this.normalizeStorageKey(storageKey);
    const driver = driverOverride ?? this.driver;

    if (driver === 'database') {
      if (!this.db) {
        throw new NotFoundException('Stored file is unavailable or deleted');
      }
      await this.ensureDatabaseTable();
      const res = await this.db.query<{ content: Buffer }>(
        `SELECT content FROM storage_objects WHERE storage_key = $1`,
        [normalizedKey],
      );
      if (res.rowCount === 0 || !res.rows[0]?.content) {
        throw new NotFoundException('Stored file is unavailable or deleted');
      }
      return Buffer.isBuffer(res.rows[0].content)
        ? res.rows[0].content
        : Buffer.from(res.rows[0].content);
    }

    if (driver === 'supabase') {
      const res = await fetch(this.getSupabaseObjectUrl(normalizedKey), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${this.supabaseServiceRoleKey}`,
          apikey: this.supabaseServiceRoleKey!,
        },
      });
      if (!res.ok) {
        throw new NotFoundException('Stored file is unavailable or deleted');
      }
      const arr = await res.arrayBuffer();
      return Buffer.from(arr);
    }

    const target = this.resolveSafePath(normalizedKey);
    try {
      return await fs.readFile(target);
    } catch {
      throw new NotFoundException('Stored file is unavailable or deleted');
    }
  }

  private async deleteRawObject(
    storageKey: string,
    driverOverride?: StorageDriver,
  ): Promise<void> {
    const normalizedKey = this.normalizeStorageKey(storageKey);
    const driver = driverOverride ?? this.driver;

    if (driver === 'database') {
      if (!this.db) return;
      await this.ensureDatabaseTable();
      await this.db.query(`DELETE FROM storage_objects WHERE storage_key = $1`, [
        normalizedKey,
      ]);
      return;
    }

    if (driver === 'supabase') {
      const encodedPath = normalizedKey
        .split('/')
        .map((seg) => encodeURIComponent(seg))
        .join('/');
      await fetch(
        `${this.supabaseUrl}/storage/v1/object/${encodeURIComponent(this.supabaseBucket)}/${encodedPath}`,
        {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${this.supabaseServiceRoleKey}`,
            apikey: this.supabaseServiceRoleKey!,
          },
        },
      ).catch(() => undefined);
      return;
    }

    const target = this.resolveSafePath(normalizedKey);
    try {
      const stat = await fs.stat(target);
      if (stat.isFile() && stat.size > 0) {
        await fs.writeFile(
          target,
          Buffer.alloc(Math.min(stat.size, 65536), 0),
        );
      }
      await fs.unlink(target);
      await this.pruneEmptyParentDirs(path.dirname(target));
    } catch {
      // File may already be deleted
    }
  }

  private async pruneEmptyParentDirs(dirPath: string): Promise<void> {
    const rootResolved = path.resolve(this.rootDir);
    let current = path.resolve(dirPath);
    while (current.startsWith(`${rootResolved}${path.sep}`)) {
      try {
        const entries = await fs.readdir(current);
        if (entries.length > 0) break;
        await fs.rmdir(current);
        current = path.dirname(current);
      } catch {
        break;
      }
    }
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
    const { ciphertext, ivHex, authTagHex } =
      this.cryptoService.encryptBuffer(plaintext);
    const savedKey = await this.putRawObject(
      storageKey,
      ciphertext,
      'private_encrypted',
    );
    return {
      storageKey: savedKey,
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
    const ciphertext = await this.getRawObject(storageKey);
    return this.cryptoService.decryptBuffer(ciphertext, ivHex, authTagHex);
  }

  async putPublicAssetObject(
    storageKey: string,
    content: Buffer,
  ): Promise<string> {
    return this.putRawObject(storageKey, content, 'public_asset');
  }

  async getPublicAssetObject(storageKey: string): Promise<Buffer> {
    return this.getRawObject(storageKey);
  }

  async deleteObject(storageKey: string): Promise<void> {
    await this.deleteRawObject(storageKey);
  }

  /** Helper used in tests to exercise explicit driver backends without reloading module env. */
  async testDriverRoundtrip(
    driver: StorageDriver,
    storageKey: string,
    plaintext: Buffer,
  ): Promise<{ decrypted: Buffer; existsAfterDelete: boolean }> {
    const { ciphertext, ivHex, authTagHex } =
      this.cryptoService.encryptBuffer(plaintext);
    await this.putRawObject(storageKey, ciphertext, 'private_encrypted', driver);
    const fetchedCipher = await this.getRawObject(storageKey, driver);
    const decrypted = this.cryptoService.decryptBuffer(
      fetchedCipher,
      ivHex,
      authTagHex,
    );
    await this.deleteRawObject(storageKey, driver);
    let existsAfterDelete = true;
    try {
      await this.getRawObject(storageKey, driver);
    } catch {
      existsAfterDelete = false;
    }
    return { decrypted, existsAfterDelete };
  }
}
