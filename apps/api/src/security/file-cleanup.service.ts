import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { StorageService } from './storage.service';
import { AuditService } from './audit.service';

@Injectable()
export class FileCleanupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FileCleanupService.name);
  private intervalHandle: NodeJS.Timeout | null = null;

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit(): void {
    this.intervalHandle = setInterval(() => {
      this.sweepExpiredFiles().catch((err) => {
        this.logger.error('Scheduled file cleanup error', err);
      });
    }, 60_000);
  }

  onModuleDestroy(): void {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
    }
  }

  async deleteOrderFilesImmediately(
    orderId: string,
    reason: string,
  ): Promise<number> {
    const res = await this.db.query<{
      id: string;
      shop_id: string;
      storage_key: string;
      is_sensitive_aadhaar: boolean;
    }>(
      `SELECT of.id, of.shop_id, of.storage_key, of.is_sensitive_aadhaar
       FROM order_files of
       JOIN order_items oi ON oi.id = of.order_item_id
       WHERE oi.order_id = $1 AND of.deleted_at IS NULL`,
      [orderId],
    );

    let deletedCount = 0;
    for (const row of res.rows) {
      await this.storage.deleteObject(row.storage_key);
      await this.db.query(
        `UPDATE order_files SET deleted_at = NOW(), deletion_reason = $2 WHERE id = $1`,
        [row.id, reason],
      );
      await this.audit.log({
        actorType: 'system',
        shopId: row.shop_id,
        action: 'file.deleted',
        resourceType: 'order_file',
        resourceId: row.id,
        metadata: { reason, isSensitiveAadhaar: row.is_sensitive_aadhaar },
      });
      deletedCount++;
    }
    return deletedCount;
  }

  async sweepExpiredFiles(): Promise<number> {
    const res = await this.db.query<{
      id: string;
      shop_id: string;
      storage_key: string;
      is_sensitive_aadhaar: boolean;
    }>(
      `SELECT id, shop_id, storage_key, is_sensitive_aadhaar
       FROM order_files
       WHERE deleted_at IS NULL AND delete_after <= NOW()
       LIMIT 100`,
    );

    let count = 0;
    for (const row of res.rows) {
      await this.storage.deleteObject(row.storage_key);
      await this.db.query(
        `UPDATE order_files SET deleted_at = NOW(), deletion_reason = 'ttl_expired_sweep' WHERE id = $1`,
        [row.id],
      );
      await this.audit.log({
        actorType: 'system',
        shopId: row.shop_id,
        action: 'file.deleted',
        resourceType: 'order_file',
        resourceId: row.id,
        metadata: {
          reason: 'ttl_expired_sweep',
          isSensitiveAadhaar: row.is_sensitive_aadhaar,
        },
      });
      count++;
    }
    return count;
  }
}
