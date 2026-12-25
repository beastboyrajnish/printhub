import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { NotificationsGateway } from './notifications.gateway';

@Injectable()
export class NotificationsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly gateway: NotificationsGateway,
  ) {}

  async notifyShop(params: {
    shopId: string;
    orderId?: string | null;
    channel?: 'in_app' | 'desktop';
    severity?: 'info' | 'success' | 'warning' | 'error';
    title: string;
    body: string;
    event: string;
    payload?: Record<string, unknown>;
  }) {
    const res = await this.db.query(
      `INSERT INTO notifications (shop_id, order_id, channel, severity, title, body, payload)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
       RETURNING id, shop_id, order_id, channel, severity, title, body, payload, created_at`,
      [
        params.shopId,
        params.orderId ?? null,
        params.channel ?? 'desktop',
        params.severity ?? 'info',
        params.title,
        params.body,
        JSON.stringify(params.payload ?? {}),
      ],
    );
    const notification = res.rows[0];
    this.gateway.emitToShop(params.shopId, params.event, {
      notification,
      ...(params.payload ?? {}),
    });
    return notification;
  }

  async notifyOrder(params: {
    shopId: string;
    orderId: string;
    orderCode: string;
    title: string;
    body: string;
    event: string;
    payload?: Record<string, unknown>;
  }) {
    await this.db.query(
      `INSERT INTO notifications (shop_id, order_id, channel, severity, title, body, payload)
       VALUES ($1, $2, 'customer_web', 'info', $3, $4, $5::jsonb)`,
      [
        params.shopId,
        params.orderId,
        params.title,
        params.body,
        JSON.stringify(params.payload ?? {}),
      ],
    );
    this.gateway.emitToOrder(params.orderCode, params.event, {
      orderCode: params.orderCode,
      title: params.title,
      body: params.body,
      ...(params.payload ?? {}),
    });
  }

  async listForShop(shopId: string, unreadOnly = false) {
    const whereUnread = unreadOnly ? 'AND read_at IS NULL' : '';
    const res = await this.db.query(
      `SELECT id, order_id, channel, severity, title, body, payload, read_at, created_at
       FROM notifications
       WHERE shop_id = $1 AND channel IN ('in_app', 'desktop') ${whereUnread}
       ORDER BY created_at DESC
       LIMIT 100`,
      [shopId],
    );
    return res.rows;
  }

  async markRead(shopId: string, notificationId: string) {
    await this.db.query(
      `UPDATE notifications SET read_at = NOW() WHERE id = $1 AND shop_id = $2`,
      [notificationId, shopId],
    );
    return { ok: true };
  }

  async markAllRead(shopId: string) {
    await this.db.query(
      `UPDATE notifications SET read_at = NOW() WHERE shop_id = $1 AND read_at IS NULL AND channel IN ('in_app', 'desktop')`,
      [shopId],
    );
    return { ok: true };
  }

  async deleteOne(shopId: string, notificationId: string) {
    const res = await this.db.query(
      `DELETE FROM notifications
       WHERE id = $1 AND shop_id = $2 AND channel IN ('in_app', 'desktop')`,
      [notificationId, shopId],
    );
    return { ok: true, deletedCount: res.rowCount ?? 0 };
  }

  async clearForShop(shopId: string, scope: 'old' | 'all' = 'old') {
    const filterSql =
      scope === 'all'
        ? ''
        : `AND (read_at IS NOT NULL OR created_at < NOW() - INTERVAL '24 hours')`;
    const res = await this.db.query(
      `DELETE FROM notifications
       WHERE shop_id = $1 AND channel IN ('in_app', 'desktop') ${filterSql}`,
      [shopId],
    );
    return { ok: true, deletedCount: res.rowCount ?? 0 };
  }
}
