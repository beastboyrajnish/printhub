import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

export interface AuditEntry {
  actorType:
    | 'customer_guest'
    | 'shopkeeper'
    | 'staff'
    | 'admin'
    | 'local_agent'
    | 'system';
  actorId?: string | null;
  shopId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  ipAddress?: string | null;
  metadata?: Record<string, unknown>;
}

@Injectable()
export class AuditService {
  constructor(private readonly db: DatabaseService) {}

  /**
   * Records security/operational events without ever storing sensitive
   * document contents or Aadhaar details.
   */
  async log(entry: AuditEntry): Promise<void> {
    await this.db.query(
      `INSERT INTO audit_logs (
        actor_type, actor_id, shop_id, action, resource_type, resource_id, ip_address, metadata
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
      [
        entry.actorType,
        entry.actorId ?? null,
        entry.shopId ?? null,
        entry.action,
        entry.resourceType,
        entry.resourceId ?? null,
        entry.ipAddress ?? null,
        JSON.stringify(entry.metadata ?? {}),
      ],
    );
  }
}
