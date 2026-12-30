import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { AuditService } from '../security/audit.service';
import { StorageService } from '../security/storage.service';
import { GatewayProvider } from '@printhub/shared';
import { RazorpayGatewayService } from '../payments/razorpay-gateway.service';
import { PaymentsService } from '../payments/payments.service';

@Injectable()
export class AdminService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly gateway: RazorpayGatewayService,
    private readonly payments: PaymentsService,
  ) {}

  async getOverview() {
    const shopsRes = await this.db.query(
      `SELECT
         COUNT(*)::int AS total_shops,
         COUNT(*) FILTER (WHERE status = 'active')::int AS active_shops,
         COUNT(*) FILTER (WHERE status = 'suspended')::int AS suspended_shops,
         COUNT(*) FILTER (WHERE is_verified = true)::int AS verified_shops
       FROM shops`,
    );

    const subsRes = await this.db.query(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'trial')::int AS trial_count,
         COUNT(*) FILTER (WHERE status = 'active')::int AS paid_active_count,
         COUNT(*) FILTER (WHERE status = 'grace_period')::int AS grace_count,
         COUNT(*) FILTER (WHERE status = 'suspended')::int AS suspended_count
       FROM subscriptions`,
    );

    const subRevRes = await this.db.query(
      `SELECT COALESCE(SUM(amount_inr), 0)::numeric(10,2) AS total_subscription_revenue
       FROM subscription_payments
       WHERE status = 'paid'`,
    );

    const ordersRes = await this.db.query(
      `SELECT
         COUNT(*)::int AS total_orders,
         COUNT(*) FILTER (WHERE created_at >= DATE_TRUNC('day', NOW()))::int AS today_orders,
         COUNT(*) FILTER (WHERE status = 'print_failed')::int AS failed_orders,
         COUNT(*) FILTER (WHERE status = 'refund_pending')::int AS refund_pending_orders,
         COALESCE(SUM(total_amount), 0)::numeric(12,2) AS gross_shop_print_volume
       FROM orders`,
    );

    const complaintsRes = await this.db.query(
      `SELECT COUNT(*) FILTER (WHERE status IN ('open', 'investigating'))::int AS open_complaints
       FROM complaints`,
    );

    const settlementOverview = await this.payments.getAdminSettlementOverview();

    return {
      shops: shopsRes.rows[0],
      subscriptions: {
        ...subsRes.rows[0],
        totalSubscriptionRevenueInr: Number(
          subRevRes.rows[0].total_subscription_revenue,
        ),
      },
      orders: ordersRes.rows[0],
      openComplaints: complaintsRes.rows[0].open_complaints,
      settlements: settlementOverview,
    };
  }

  async listShops() {
    const res = await this.db.query(
      `SELECT s.*,
              sub.status AS subscription_status,
              sub.trial_ends_at,
              sub.current_period_end,
              sub.grace_ends_at,
              (SELECT COUNT(*)::int FROM orders o WHERE o.shop_id = s.id) AS total_orders,
              (SELECT COUNT(*)::int FROM printers p WHERE p.shop_id = s.id) AS printer_count
       FROM shops s
       LEFT JOIN subscriptions sub ON sub.shop_id = s.id
       ORDER BY s.created_at DESC`,
    );
    return res.rows;
  }

  async setShopVerification(shopId: string, isVerified: boolean, adminId: string) {
    const res = await this.db.query(
      `UPDATE shops SET is_verified = $2, updated_at = NOW() WHERE id = $1 RETURNING id, name, is_verified`,
      [shopId, isVerified],
    );
    if (res.rowCount === 0) throw new NotFoundException('Shop not found.');
    await this.audit.log({
      actorType: 'admin',
      actorId: adminId,
      shopId,
      action: isVerified ? 'admin.shop_verified' : 'admin.shop_unverified',
      resourceType: 'shop',
      resourceId: shopId,
    });
    return res.rows[0];
  }

  async setShopStatus(
    shopId: string,
    status: 'active' | 'suspended',
    adminId: string,
    reason?: string,
  ) {
    if (!['active', 'suspended'].includes(status)) {
      throw new BadRequestException('Status must be active or suspended.');
    }
    const res = await this.db.query(
      `UPDATE shops SET status = $2, updated_at = NOW() WHERE id = $1 RETURNING id, name, status`,
      [shopId, status],
    );
    if (res.rowCount === 0) throw new NotFoundException('Shop not found.');
    await this.audit.log({
      actorType: 'admin',
      actorId: adminId,
      shopId,
      action: `admin.shop_${status}`,
      resourceType: 'shop',
      resourceId: shopId,
      metadata: { reason: reason || null },
    });
    return res.rows[0];
  }

  async deleteInactiveShop(shopId: string, adminId: string) {
    const shopRes = await this.db.query<{
      id: string;
      name: string;
      slug: string;
      status: string;
      logo_storage_key: string | null;
      upi_qr_storage_key: string | null;
    }>(
      `SELECT id, name, slug, status, logo_storage_key, upi_qr_storage_key
       FROM shops WHERE id = $1`,
      [shopId],
    );
    if (shopRes.rowCount === 0) {
      throw new NotFoundException('Shop not found.');
    }
    const shop = shopRes.rows[0];
    if (shop.status === 'active') {
      throw new BadRequestException(
        'Cannot delete an active shop. Suspend the shop first before deleting.',
      );
    }

    const activeFilesRes = await this.db.query<{ storage_key: string }>(
      `SELECT storage_key FROM order_files WHERE shop_id = $1 AND deleted_at IS NULL`,
      [shopId],
    );
    const keysToDelete: string[] = [];
    if (shop.logo_storage_key) keysToDelete.push(shop.logo_storage_key);
    if (shop.upi_qr_storage_key) keysToDelete.push(shop.upi_qr_storage_key);
    for (const row of activeFilesRes.rows) {
      keysToDelete.push(row.storage_key);
    }

    await this.db.query(`DELETE FROM shops WHERE id = $1`, [shopId]);

    await Promise.all(
      keysToDelete.map((k) => this.storage.deleteObject(k).catch(() => undefined)),
    );

    await this.audit.log({
      actorType: 'admin',
      actorId: adminId,
      action: 'admin.shop_deleted',
      resourceType: 'shop',
      resourceId: shopId,
      metadata: {
        name: shop.name,
        slug: shop.slug,
        previousStatus: shop.status,
        deletedStorageObjects: keysToDelete.length,
      },
    });

    return { ok: true, deletedId: shopId, slug: shop.slug };
  }

  async listSubscriptions() {
    const res = await this.db.query(
      `SELECT sub.*, s.name AS shop_name, s.slug AS shop_slug, s.status AS shop_status
       FROM subscriptions sub
       JOIN shops s ON s.id = sub.shop_id
       ORDER BY sub.updated_at DESC`,
    );
    return res.rows;
  }

  async extendTrial(shopId: string, extraDays: number, adminId: string) {
    if (!Number.isInteger(extraDays) || extraDays < 1 || extraDays > 90) {
      throw new BadRequestException('extraDays must be between 1 and 90.');
    }
    const res = await this.db.query(
      `UPDATE subscriptions
       SET status = 'trial',
           trial_ends_at = GREATEST(trial_ends_at, NOW()) + ($2 || ' days')::interval,
           updated_at = NOW()
       WHERE shop_id = $1
       RETURNING *`,
      [shopId, extraDays],
    );
    if (res.rowCount === 0) throw new NotFoundException('Subscription not found.');

    await this.db.query(
      `UPDATE shops SET status = 'active', updated_at = NOW() WHERE id = $1 AND status = 'suspended'`,
      [shopId],
    );

    await this.audit.log({
      actorType: 'admin',
      actorId: adminId,
      shopId,
      action: 'admin.trial_extended',
      resourceType: 'subscription',
      resourceId: res.rows[0].id,
      metadata: { extraDays },
    });

    return res.rows[0];
  }

  async listOrdersAndFailures() {
    const ordersRes = await this.db.query(
      `SELECT o.id, o.order_code, o.shop_id, s.name AS shop_name, s.slug AS shop_slug,
              o.status, o.payment_method, o.payment_status, o.total_amount, o.created_at
       FROM orders o
       JOIN shops s ON s.id = o.shop_id
       ORDER BY o.created_at DESC
       LIMIT 150`,
    );

    const failedJobsRes = await this.db.query(
      `SELECT pj.*, o.order_code, s.name AS shop_name, pr.name AS printer_name
       FROM print_jobs pj
       JOIN orders o ON o.id = pj.order_id
       JOIN shops s ON s.id = pj.shop_id
       LEFT JOIN printers pr ON pr.id = pj.printer_id
       WHERE pj.status = 'failed'
       ORDER BY pj.updated_at DESC
       LIMIT 100`,
    );

    return {
      orders: ordersRes.rows,
      failedJobs: failedJobsRes.rows,
    };
  }

  async listAllPayments() {
    const customerPayments = await this.db.query(
      `SELECT p.*, o.order_code, s.name AS shop_name
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       JOIN shops s ON s.id = p.shop_id
       ORDER BY p.created_at DESC
       LIMIT 150`,
    );

    const subPayments = await this.db.query(
      `SELECT sp.*, s.name AS shop_name, s.slug AS shop_slug
       FROM subscription_payments sp
       JOIN shops s ON s.id = sp.shop_id
       ORDER BY sp.paid_at DESC
       LIMIT 150`,
    );

    const eventsRes = await this.db.query(
      `SELECT id, provider, event_id, event_type, processed_at
       FROM payment_gateway_events
       ORDER BY processed_at DESC
       LIMIT 50`,
    );

    return {
      gatewayStatus: await this.gateway.getStatus(),
      platformGatewayConfig: await this.gateway.getOwnGatewayView('platform'),
      gatewayEvents: eventsRes.rows,
      customerPayments: customerPayments.rows,
      subscriptionPayments: subPayments.rows,
    };
  }

  async getPlatformGatewayConfig() {
    return this.gateway.getOwnGatewayView('platform');
  }

  async savePlatformGatewayConfig(
    adminId: string,
    body: {
      provider?: GatewayProvider;
      environment?: 'sandbox' | 'production';
      isEnabled?: boolean;
      simulatorEnabled?: boolean;
      keyId?: string;
      keySecret?: string;
      webhookSecret?: string;
      clearKeys?: boolean;
    },
  ) {
    const saved = await this.gateway.saveConfig({
      scope: 'platform',
      actorId: adminId,
      provider: body.provider,
      environment: body.environment,
      isEnabled: body.isEnabled,
      simulatorEnabled: body.simulatorEnabled,
      keyId: body.keyId,
      keySecret: body.keySecret,
      webhookSecret: body.webhookSecret,
      clearKeys: body.clearKeys,
    });
    await this.audit.log({
      actorType: 'admin',
      actorId: adminId,
      action: 'admin.platform_gateway_updated',
      resourceType: 'payment_gateway',
      metadata: {
        provider: saved.provider,
        environment: saved.environment,
        isEnabled: saved.isEnabled,
        simulatorEnabled: saved.simulatorEnabled,
        hasKeys: Boolean(saved.keyId && saved.hasKeySecret),
      },
    });
    return saved;
  }

  async testPlatformGatewayConnection(body?: {
    provider?: GatewayProvider;
    environment?: 'sandbox' | 'production';
    keyId?: string;
    keySecret?: string;
  }) {
    return this.gateway.testConnection({
      scope: 'platform',
      provider: body?.provider,
      environment: body?.environment,
      keyId: body?.keyId,
      keySecret: body?.keySecret,
    });
  }

  async refundOrderPayment(orderId: string, adminId: string, note?: string) {
    return this.payments.adminRefundOrder(orderId, adminId, note);
  }

  async getSettlementDashboard() {
    return this.payments.getAdminSettlementDashboard();
  }

  async settleShopPayments(
    adminId: string,
    body: {
      shopId: string;
      paymentIds?: string[];
      payoutMethod?: 'upi' | 'bank_transfer' | 'cashfree_payout' | 'manual';
      payoutDestination?: string;
      payoutReference: string;
      notes?: string;
    },
  ) {
    return this.payments.settleShopPayments(adminId, body);
  }

  async listComplaints() {
    const res = await this.db.query(
      `SELECT c.*, s.name AS shop_name, s.slug AS shop_slug
       FROM complaints c
       JOIN shops s ON s.id = c.shop_id
       ORDER BY c.created_at DESC`,
    );
    return res.rows;
  }

  async resolveComplaint(
    complaintId: string,
    adminId: string,
    body: { status: 'investigating' | 'resolved' | 'dismissed'; adminNotes?: string },
  ) {
    const res = await this.db.query(
      `UPDATE complaints
       SET status = $2::varchar,
           admin_notes = COALESCE($3, admin_notes),
           resolved_by_user_id = CASE WHEN $2::varchar IN ('resolved', 'dismissed') THEN $4 ELSE resolved_by_user_id END,
           resolved_at = CASE WHEN $2::varchar IN ('resolved', 'dismissed') THEN NOW() ELSE resolved_at END,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [complaintId, body.status, body.adminNotes || null, adminId],
    );
    if (res.rowCount === 0) throw new NotFoundException('Complaint not found.');

    await this.audit.log({
      actorType: 'admin',
      actorId: adminId,
      shopId: res.rows[0].shop_id,
      action: `admin.complaint_${body.status}`,
      resourceType: 'complaint',
      resourceId: complaintId,
    });
    return res.rows[0];
  }
}
