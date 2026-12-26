import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { DatabaseService } from '../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuditService } from '../security/audit.service';
import { getEnvConfig } from '../common/config/env';
import { RazorpayGatewayService } from '../payments/razorpay-gateway.service';

@Injectable()
export class SubscriptionsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SubscriptionsService.name);
  private readonly env = getEnvConfig();
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly db: DatabaseService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly gateway: RazorpayGatewayService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => {
      this.evaluateExpirationsAndGrace().catch((err) => {
        this.logger.error('Subscription evaluation error', err);
      });
    }, 300_000);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async getForShop(shopId: string) {
    const subRes = await this.db.query(
      `SELECT * FROM subscriptions WHERE shop_id = $1`,
      [shopId],
    );
    if (subRes.rowCount === 0) {
      throw new NotFoundException('Subscription not found.');
    }
    const paymentsRes = await this.db.query(
      `SELECT * FROM subscription_payments WHERE shop_id = $1 ORDER BY paid_at DESC`,
      [shopId],
    );
    return {
      subscription: subRes.rows[0],
      payments: paymentsRes.rows,
      gatewayStatus: await this.gateway.getStatus(),
      planDetails: {
        name: 'Print Hub Shop Plan',
        priceInr: this.env.subscriptionPriceInr,
        trialDays: this.env.subscriptionTrialDays,
        customerPlatformFeeInr: 0,
      },
    };
  }

  async createSubscriptionRazorpayOrder(shopId: string) {
    const subRes = await this.db.query<{
      id: string;
      monthly_price_inr: string;
      shop_name: string;
      contact_email: string | null;
      contact_phone: string | null;
    }>(
      `SELECT sub.id, sub.monthly_price_inr, s.name AS shop_name, s.contact_email, s.contact_phone
       FROM subscriptions sub
       JOIN shops s ON s.id = sub.shop_id
       WHERE sub.shop_id = $1`,
      [shopId],
    );
    if (subRes.rowCount === 0) {
      throw new NotFoundException('Subscription not found.');
    }
    const sub = subRes.rows[0];
    const amountInr = Number(sub.monthly_price_inr || this.env.subscriptionPriceInr);

    const rzOrder = await this.gateway.createOrder({
      amountInr,
      receipt: `sub_${sub.id.slice(0, 8)}_${Date.now().toString(36)}`,
      customerName: sub.shop_name,
      customerEmail: sub.contact_email || undefined,
      customerPhone: sub.contact_phone || undefined,
      returnUrl: `${this.env.appPublicUrl}/dashboard`,
      notes: {
        kind: 'shop_subscription',
        shopId,
        subscriptionId: sub.id,
      },
    });

    return {
      ...rzOrder,
      amountInr,
      shopName: sub.shop_name,
      contactEmail: sub.contact_email,
      contactPhone: sub.contact_phone,
    };
  }

  async simulateRazorpaySubscription(
    shopId: string,
    actorId: string,
    gatewayOrderId: string,
  ) {
    const gwStatus = await this.gateway.getStatus();
    if (gwStatus.mode !== 'simulator') {
      throw new ForbiddenException(
        'Test simulator is disabled when live/test gateway keys are active or in production.',
      );
    }
    const prefix =
      gatewayOrderId.startsWith('cf_ord_sim_') || gwStatus.provider === 'cashfree'
        ? 'cf_pay_sim_'
        : gatewayOrderId.startsWith('pp_ord_sim_') || gwStatus.provider === 'phonepe'
          ? 'pp_pay_sim_'
          : gatewayOrderId.startsWith('ptm_ord_sim_') || gwStatus.provider === 'paytm'
            ? 'ptm_pay_sim_'
            : 'pay_sim_';
    const gatewayPaymentId = `${prefix}${crypto.randomBytes(8).toString('hex')}`;
    const signature = this.gateway.signSimulatedCheckout(
      gatewayOrderId,
      gatewayPaymentId,
    );
    return this.verifyRazorpaySubscription(shopId, actorId, {
      gatewayOrderId,
      gatewayPaymentId,
      signature,
    });
  }

  async verifyRazorpaySubscription(
    shopId: string,
    actorId: string,
    dto: {
      gatewayOrderId: string;
      gatewayPaymentId?: string;
      signature?: string;
    },
  ) {
    const subRes = await this.db.query<{
      id: string;
      current_period_end: string | null;
      monthly_price_inr: string;
    }>(
      `SELECT id, current_period_end, monthly_price_inr FROM subscriptions WHERE shop_id = $1`,
      [shopId],
    );
    if (subRes.rowCount === 0) {
      throw new NotFoundException('Subscription not found.');
    }
    const sub = subRes.rows[0];
    const amount = Number(sub.monthly_price_inr || this.env.subscriptionPriceInr);

    const verified = await this.gateway.verifyOrderPayment({
      gatewayOrderId: dto.gatewayOrderId,
      gatewayPaymentId: dto.gatewayPaymentId,
      signature: dto.signature,
      expectedAmountInr: amount,
    });
    if (!verified.ok || !verified.gatewayPaymentId) {
      throw new BadRequestException('Invalid subscription payment verification.');
    }

    // Idempotent check
    const existing = await this.db.query(
      `SELECT 1 FROM subscription_payments WHERE gateway_payment_id = $1`,
      [verified.gatewayPaymentId],
    );
    if (existing.rowCount && existing.rowCount > 0) {
      return this.getForShop(shopId);
    }

    const providerName = verified.isSimulated
      ? `${verified.provider}_simulator`
      : verified.provider;

    await this.db.withTransaction(async (client) => {
      const startFrom =
        sub.current_period_end && new Date(sub.current_period_end) > new Date()
          ? new Date(sub.current_period_end)
          : new Date();
      const periodEnd = new Date(startFrom);
      periodEnd.setDate(periodEnd.getDate() + 30);

      await client.query(
        `UPDATE subscriptions
         SET status = 'active',
             current_period_start = $2,
             current_period_end = $3,
             grace_ends_at = NULL,
             updated_at = NOW()
         WHERE id = $1`,
        [sub.id, startFrom.toISOString(), periodEnd.toISOString()],
      );

      await client.query(
        `INSERT INTO subscription_payments (
          subscription_id, shop_id, amount_inr, status, payment_reference,
          provider_name, gateway_order_id, gateway_payment_id, gateway_signature,
          period_start, period_end
        ) VALUES ($1, $2, $3, 'paid', $4, $5, $6, $4, $7, $8, $9)`,
        [
          sub.id,
          shopId,
          amount,
          verified.gatewayPaymentId,
          providerName,
          dto.gatewayOrderId,
          dto.signature || null,
          startFrom.toISOString(),
          periodEnd.toISOString(),
        ],
      );

      await client.query(
        `UPDATE shops SET status = 'active', updated_at = NOW() WHERE id = $1 AND status = 'suspended'`,
        [shopId],
      );
    });

    await this.audit.log({
      actorType: 'shopkeeper',
      actorId,
      shopId,
      action: 'subscription.renewed_gateway',
      resourceType: 'subscription',
      resourceId: sub.id,
      metadata: {
        providerName,
        amountInr: amount,
        gatewayOrderId: dto.gatewayOrderId,
        gatewayPaymentId: verified.gatewayPaymentId,
      },
    });

    return this.getForShop(shopId);
  }

  async renewSubscription(
    shopId: string,
    actorId: string,
    paymentReference?: string,
  ) {
    const subRes = await this.db.query<{
      id: string;
      current_period_end: string | null;
      monthly_price_inr: string;
    }>(`SELECT id, current_period_end, monthly_price_inr FROM subscriptions WHERE shop_id = $1`, [
      shopId,
    ]);
    if (subRes.rowCount === 0) {
      throw new NotFoundException('Subscription not found.');
    }
    const sub = subRes.rows[0];
    const amount = Number(sub.monthly_price_inr || this.env.subscriptionPriceInr);
    const ref =
      paymentReference?.trim() || `SUB-${Date.now().toString(36).toUpperCase()}`;

    await this.db.withTransaction(async (client) => {
      const startFrom =
        sub.current_period_end && new Date(sub.current_period_end) > new Date()
          ? new Date(sub.current_period_end)
          : new Date();
      const periodEnd = new Date(startFrom);
      periodEnd.setDate(periodEnd.getDate() + 30);

      await client.query(
        `UPDATE subscriptions
         SET status = 'active',
             current_period_start = $2,
             current_period_end = $3,
             grace_ends_at = NULL,
             updated_at = NOW()
         WHERE id = $1`,
        [sub.id, startFrom.toISOString(), periodEnd.toISOString()],
      );

      await client.query(
        `INSERT INTO subscription_payments (
          subscription_id, shop_id, amount_inr, status, payment_reference, period_start, period_end
        ) VALUES ($1, $2, $3, 'paid', $4, $5, $6)`,
        [
          sub.id,
          shopId,
          amount,
          ref,
          startFrom.toISOString(),
          periodEnd.toISOString(),
        ],
      );

      await client.query(
        `UPDATE shops SET status = 'active', updated_at = NOW() WHERE id = $1 AND status = 'suspended'`,
        [shopId],
      );
    });

    await this.audit.log({
      actorType: 'shopkeeper',
      actorId,
      shopId,
      action: 'subscription.renewed',
      resourceType: 'subscription',
      resourceId: sub.id,
      metadata: { amountInr: amount, paymentReference: ref },
    });

    return this.getForShop(shopId);
  }

  async evaluateExpirationsAndGrace(): Promise<void> {
    // 1. Move expired trials or expired active periods into grace_period
    const enteringGrace = await this.db.query<{
      id: string;
      shop_id: string;
      grace_period_days: number;
    }>(
      `UPDATE subscriptions
       SET status = 'grace_period',
           grace_ends_at = NOW() + (grace_period_days || ' days')::interval,
           updated_at = NOW()
       WHERE (status = 'trial' AND trial_ends_at <= NOW())
          OR (status = 'active' AND current_period_end IS NOT NULL AND current_period_end <= NOW())
       RETURNING id, shop_id, grace_period_days`,
    );

    for (const row of enteringGrace.rows) {
      await this.notifications.notifyShop({
        shopId: row.shop_id,
        severity: 'warning',
        title: 'Subscription Grace Period Started',
        body: `Your trial or billing cycle ended. Renew your ₹${this.env.subscriptionPriceInr}/month plan within ${row.grace_period_days} days to prevent shop suspension.`,
        event: 'subscription.grace_period',
      });
    }

    // 2. Suspend shops past grace period
    const expiredGrace = await this.db.query<{ id: string; shop_id: string }>(
      `UPDATE subscriptions
       SET status = 'suspended', updated_at = NOW()
       WHERE status = 'grace_period' AND grace_ends_at IS NOT NULL AND grace_ends_at <= NOW()
       RETURNING id, shop_id`,
    );

    for (const row of expiredGrace.rows) {
      await this.db.query(
        `UPDATE shops SET status = 'suspended', updated_at = NOW() WHERE id = $1`,
        [row.shop_id],
      );
      await this.notifications.notifyShop({
        shopId: row.shop_id,
        severity: 'error',
        title: 'Shop Suspended — Subscription Expired',
        body: 'Your grace period has ended. Renew your subscription to reactivate customer QR orders.',
        event: 'subscription.suspended',
      });
    }
  }
}
