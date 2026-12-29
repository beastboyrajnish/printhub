import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { GatewayProvider } from '@printhub/shared';
import { getEnvConfig } from '../common/config/env';
import { DatabaseService } from '../database/database.service';
import { CryptoService } from '../security/crypto.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuditService } from '../security/audit.service';
import { PrintersService } from '../printers/printers.service';
import { RazorpayGatewayService } from './razorpay-gateway.service';

export interface PaymentProviderAdapter {
  readonly providerName: string;
  supportsAutomaticVerification: boolean;
  supportsAutomaticRefund: boolean;
  createRefundInstructions(amount: number, reference?: string | null): string;
}

export class StaticUpiQrAdapter implements PaymentProviderAdapter {
  readonly providerName = 'static_upi_qr';
  readonly supportsAutomaticVerification = false;
  readonly supportsAutomaticRefund = false;

  createRefundInstructions(amount: number, reference?: string | null): string {
    return `Manual refund required for ₹${amount.toFixed(2)}${reference ? ` (Ref: ${reference})` : ''}. Because static UPI QR codes do not support automatic refunds, please settle directly with the shopkeeper at the counter or via UPI transfer.`;
  }
}

@Injectable()
export class PaymentsService {
  private readonly env = getEnvConfig();
  private readonly defaultProvider: PaymentProviderAdapter =
    new StaticUpiQrAdapter();

  constructor(
    private readonly db: DatabaseService,
    private readonly crypto: CryptoService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly printers: PrintersService,
    private readonly gateway: RazorpayGatewayService,
  ) {}

  async getProviderInfo() {
    const gw = await this.gateway.getStatus();
    return {
      providerName: gw.available ? gw.provider : this.defaultProvider.providerName,
      gateway: gw,
      supportsAutomaticVerification: gw.supportsAutomaticVerification,
      supportsAutomaticRefund: gw.supportsAutomaticRefund,
    };
  }

  async createCustomerRazorpayOrder(trackingToken: string) {
    const tokenHash = this.crypto.hashToken(trackingToken);
    const res = await this.db.query<{
      id: string;
      order_code: string;
      shop_id: string;
      shop_name: string;
      customer_label: string;
      payment_method: string;
      payment_status: string;
      status: string;
      total_amount: string;
    }>(
      `SELECT o.id, o.order_code, o.shop_id, s.name AS shop_name, o.customer_label,
              o.payment_method, o.payment_status, o.status, o.total_amount
       FROM orders o
       JOIN shops s ON s.id = o.shop_id
       WHERE o.tracking_token_hash = $1`,
      [tokenHash],
    );
    if (res.rowCount === 0) {
      throw new NotFoundException('Order not found for this tracking link.');
    }
    const order = res.rows[0];
    if (!['razorpay', 'cashfree', 'phonepe', 'paytm'].includes(order.payment_method)) {
      throw new BadRequestException('Order is not configured for online gateway payment.');
    }
    if (order.payment_status === 'verified') {
      throw new BadRequestException('Order payment is already verified.');
    }
    if (['rejected', 'cancelled', 'expired'].includes(order.status)) {
      throw new BadRequestException('Cannot pay for a closed order.');
    }

    const amountInr = Number(order.total_amount);
    const rzOrder = await this.gateway.createOrder({
      amountInr,
      receipt: order.order_code,
      shopId: order.shop_id,
      customerName: order.customer_label,
      returnUrl: `${this.env.appPublicUrl}/track/${trackingToken}`,
      notes: {
        kind: 'customer_order',
        orderId: order.id,
        orderCode: order.order_code,
        shopId: order.shop_id,
      },
    });

    await this.db.query(
      `UPDATE payments
       SET gateway_order_id = $2,
           provider_name = $3,
           updated_at = NOW()
       WHERE order_id = $1`,
      [
        order.id,
        rzOrder.gatewayOrderId,
        rzOrder.isSimulated ? `${rzOrder.provider}_simulator` : rzOrder.provider,
      ],
    );

    return {
      ...rzOrder,
      orderCode: order.order_code,
      shopName: order.shop_name,
      customerLabel: order.customer_label,
    };
  }

  async simulateCustomerRazorpayCheckout(
    trackingToken: string,
    gatewayOrderId: string,
  ) {
    const tokenHash = this.crypto.hashToken(trackingToken);
    const ordRes = await this.db.query<{ shop_id: string }>(
      `SELECT shop_id FROM orders WHERE tracking_token_hash = $1`,
      [tokenHash],
    );
    const shopId = ordRes.rows[0]?.shop_id;
    const gwStatus = await this.gateway.getStatus(shopId);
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
    return this.verifyCustomerRazorpayPayment(trackingToken, {
      gatewayOrderId,
      gatewayPaymentId,
      signature,
    });
  }

  async verifyCustomerRazorpayPayment(
    trackingToken: string,
    dto: {
      gatewayOrderId: string;
      gatewayPaymentId?: string;
      signature?: string;
    },
  ) {
    const tokenHash = this.crypto.hashToken(trackingToken);
    const res = await this.db.query<{
      id: string;
      order_code: string;
      shop_id: string;
      payment_method: string;
      payment_status: string;
      status: string;
      total_amount: string;
      acceptance_mode: string;
      gateway_order_id: string | null;
      customer_label: string;
    }>(
      `SELECT o.id, o.order_code, o.shop_id, o.payment_method, o.payment_status, o.status,
              o.total_amount, s.acceptance_mode, p.gateway_order_id, o.customer_label
       FROM orders o
       JOIN shops s ON s.id = o.shop_id
       JOIN payments p ON p.order_id = o.id
       WHERE o.tracking_token_hash = $1`,
      [tokenHash],
    );
    if (res.rowCount === 0) {
      throw new NotFoundException('Order not found for this tracking link.');
    }
    const order = res.rows[0];
    if (!['razorpay', 'cashfree', 'phonepe', 'paytm'].includes(order.payment_method)) {
      throw new BadRequestException('Order is not configured for online gateway payment.');
    }
    if (order.payment_status === 'verified') {
      return { ok: true, paymentStatus: 'verified', alreadyVerified: true };
    }
    if (
      !order.gateway_order_id ||
      order.gateway_order_id !== dto.gatewayOrderId
    ) {
      throw new BadRequestException('Gateway order ID mismatch.');
    }

    const verified = await this.gateway.verifyOrderPayment({
      gatewayOrderId: dto.gatewayOrderId,
      gatewayPaymentId: dto.gatewayPaymentId,
      signature: dto.signature,
      expectedAmountInr: Number(order.total_amount),
      shopId: order.shop_id,
    });
    if (!verified.ok || !verified.gatewayPaymentId) {
      throw new BadRequestException('Unable to verify online payment.');
    }

    return this.markOrderRazorpayVerified({
      orderId: order.id,
      orderCode: order.order_code,
      shopId: order.shop_id,
      acceptanceMode: order.acceptance_mode,
      orderStatus: order.status,
      totalAmount: Number(order.total_amount),
      gatewayOrderId: dto.gatewayOrderId,
      gatewayPaymentId: verified.gatewayPaymentId,
      signature: dto.signature || null,
      provider: verified.provider,
      source: 'checkout_verify',
    });
  }

  private async markOrderRazorpayVerified(params: {
    orderId: string;
    orderCode: string;
    shopId: string;
    acceptanceMode: string;
    orderStatus: string;
    totalAmount: number;
    gatewayOrderId: string;
    gatewayPaymentId: string;
    signature: string | null;
    provider?: GatewayProvider;
    source: 'checkout_verify' | 'webhook';
  }) {
    const providerLabel =
      params.provider === 'cashfree'
        ? 'Cashfree'
        : params.provider === 'phonepe'
          ? 'PhonePe'
          : params.provider === 'paytm'
            ? 'Paytm'
            : 'Razorpay';
    await this.db.withTransaction(async (client) => {
      await client.query(
        `UPDATE payments
         SET verification_status = 'verified',
             provider_reference = $2,
             gateway_order_id = $3,
             gateway_payment_id = $2,
             gateway_signature = COALESCE($4, gateway_signature),
             payment_timestamp = COALESCE(payment_timestamp, NOW()),
             verification_timestamp = NOW(),
             verification_note = $5,
             updated_at = NOW()
         WHERE order_id = $1`,
        [
          params.orderId,
          params.gatewayPaymentId,
          params.gatewayOrderId,
          params.signature,
          `Automatically verified via ${providerLabel} (${params.source})`,
        ],
      );

      await client.query(
        `UPDATE orders
         SET payment_status = 'verified',
             status = CASE
               WHEN status = 'payment_pending' AND $2 = 'auto' THEN 'accepted'
               WHEN status = 'payment_pending' THEN 'pending'
               ELSE status
             END,
             accepted_at = CASE
               WHEN status = 'payment_pending' AND $2 = 'auto' THEN NOW()
               ELSE accepted_at
             END,
             updated_at = NOW()
         WHERE id = $1`,
        [params.orderId, params.acceptanceMode],
      );
    });

    const autoAccepted =
      params.acceptanceMode === 'auto' &&
      ['payment_pending', 'pending'].includes(params.orderStatus);

    if (autoAccepted) {
      await this.printers.enqueueForOrder(params.orderId, params.shopId);
    }

    await Promise.all([
      this.notifications.notifyShop({
        shopId: params.shopId,
        orderId: params.orderId,
        severity: 'success',
        title: `Paid Online — ${params.orderCode}`,
        body: `₹${params.totalAmount.toFixed(2)} verified via ${providerLabel} (${params.gatewayPaymentId}).`,
        event: 'order.created',
        payload: {
          orderId: params.orderId,
          orderCode: params.orderCode,
          paymentMethod: params.provider || 'razorpay',
          paymentStatus: 'verified',
          status: autoAccepted ? 'queued' : 'pending',
        },
      }),
      this.notifications.notifyOrder({
        shopId: params.shopId,
        orderId: params.orderId,
        orderCode: params.orderCode,
        title: 'Online Payment Verified',
        body: autoAccepted
          ? `Payment verified via ${providerLabel} and your print job is queued.`
          : `Payment verified via ${providerLabel}. Waiting for shopkeeper acceptance.`,
        event: 'order.updated',
        payload: {
          paymentStatus: 'verified',
          status: autoAccepted ? 'queued' : 'pending',
        },
      }),
      this.audit.log({
        actorType: 'system',
        shopId: params.shopId,
        action:
          params.provider === 'cashfree'
            ? 'payment.cashfree_verified'
            : params.provider === 'phonepe'
              ? 'payment.phonepe_verified'
              : params.provider === 'paytm'
                ? 'payment.paytm_verified'
                : 'payment.razorpay_verified',
        resourceType: 'order',
        resourceId: params.orderId,
        metadata: {
          gatewayOrderId: params.gatewayOrderId,
          gatewayPaymentId: params.gatewayPaymentId,
          source: params.source,
        },
      }),
    ]);

    return {
      ok: true,
      paymentStatus: 'verified',
      gatewayPaymentId: params.gatewayPaymentId,
      autoAccepted,
    };
  }

  async issueAutomaticRazorpayRefund(params: {
    orderId: string;
    shopId: string;
    actorType: 'shopkeeper' | 'staff' | 'admin' | 'local_agent' | 'system';
    actorId: string;
    reason?: string;
  }): Promise<{ refundId: string; refundInstructions: string }> {
    const res = await this.db.query<{
      order_code: string;
      total_amount: string;
      payment_method: string;
      payment_status: string;
      gateway_order_id: string | null;
      gateway_payment_id: string | null;
      gateway_refund_id: string | null;
    }>(
      `SELECT o.order_code, o.total_amount, o.payment_method, o.payment_status,
              p.gateway_order_id, p.gateway_payment_id, p.gateway_refund_id
       FROM orders o
       JOIN payments p ON p.order_id = o.id
       WHERE o.id = $1 AND o.shop_id = $2`,
      [params.orderId, params.shopId],
    );
    if (res.rowCount === 0) {
      throw new NotFoundException('Order payment record not found.');
    }
    const row = res.rows[0];
    if (
      !['razorpay', 'cashfree', 'phonepe', 'paytm'].includes(row.payment_method) ||
      !row.gateway_payment_id
    ) {
      throw new BadRequestException(
        'Automatic gateway refund is only available for verified online gateway payments.',
      );
    }
    const providerLabel =
      row.payment_method === 'cashfree'
        ? 'Cashfree'
        : row.payment_method === 'phonepe'
          ? 'PhonePe'
          : row.payment_method === 'paytm'
            ? 'Paytm'
            : 'Razorpay';
    if (row.gateway_refund_id) {
      return {
        refundId: row.gateway_refund_id,
        refundInstructions: `Automatic ${providerLabel} refund already processed (Refund ID: ${row.gateway_refund_id}).`,
      };
    }

    const amountInr = Number(row.total_amount);
    const refund = await this.gateway.createRefund({
      gatewayOrderId: row.gateway_order_id || undefined,
      gatewayPaymentId: row.gateway_payment_id,
      amountInr,
      shopId: params.shopId,
      providerHint:
        row.payment_method === 'cashfree'
          ? 'cashfree'
          : row.payment_method === 'phonepe'
            ? 'phonepe'
            : row.payment_method === 'paytm'
              ? 'paytm'
              : 'razorpay',
      notes: {
        orderId: params.orderId,
        orderCode: row.order_code,
        reason: (params.reason || 'Order rejected/refunded').slice(0, 120),
      },
    });

    const noteText = `Automatic refund ₹${amountInr.toFixed(2)} initiated via ${providerLabel} (Refund ID: ${refund.refundId}). Usually settles in 3–5 business days.`;

    await this.db.withTransaction(async (client) => {
      await client.query(
        `UPDATE payments
         SET verification_status = 'refunded',
             gateway_refund_id = $2,
             refund_instructions = $3,
             verification_note = COALESCE($4, verification_note),
             updated_at = NOW()
         WHERE order_id = $1`,
        [params.orderId, refund.refundId, noteText, params.reason || null],
      );
      await client.query(
        `UPDATE orders SET payment_status = 'refunded', updated_at = NOW() WHERE id = $1`,
        [params.orderId],
      );
    });

    await this.audit.log({
      actorType: params.actorType,
      actorId: params.actorId,
      shopId: params.shopId,
      action: 'payment.razorpay_refunded',
      resourceType: 'order',
      resourceId: params.orderId,
      metadata: {
        refundId: refund.refundId,
        gatewayPaymentId: row.gateway_payment_id,
        amountInr,
      },
    });

    return { refundId: refund.refundId, refundInstructions: noteText };
  }

  async adminRefundOrder(orderId: string, adminId: string, note?: string) {
    const res = await this.db.query<{
      id: string;
      shop_id: string;
      order_code: string;
      payment_method: string;
      payment_status: string;
    }>(
      `SELECT id, shop_id, order_code, payment_method, payment_status FROM orders WHERE id = $1`,
      [orderId],
    );
    if (res.rowCount === 0) {
      throw new NotFoundException('Order not found.');
    }
    const order = res.rows[0];
    if (
      ['razorpay', 'cashfree', 'phonepe', 'paytm'].includes(order.payment_method) &&
      order.payment_status === 'verified'
    ) {
      const refunded = await this.issueAutomaticRazorpayRefund({
        orderId: order.id,
        shopId: order.shop_id,
        actorType: 'admin',
        actorId: adminId,
        reason: note || 'Refunded by Platform Admin',
      });
      await this.notifications.notifyOrder({
        shopId: order.shop_id,
        orderId: order.id,
        orderCode: order.order_code,
        title: 'Automatic Refund Processed',
        body: refunded.refundInstructions,
        event: 'order.updated',
        payload: { paymentStatus: 'refunded' },
      });
      return { ok: true, paymentStatus: 'refunded', refundId: refunded.refundId };
    }
    return this.markRefundCompleted(order.shop_id, order.id, adminId, note);
  }

  async handleRazorpayWebhook(
    rawBody: Buffer | string,
    signature: string | undefined,
    payload: Record<string, unknown>,
  ) {
    const paymentEntity = (
      (payload.payload as { payment?: { entity?: Record<string, unknown> } })
        ?.payment?.entity || {}
    );
    const notes = (paymentEntity.notes as Record<string, string>) || {};
    const webhookShopId =
      notes.kind === 'customer_order' && notes.shopId ? notes.shopId : undefined;

    if (
      !signature ||
      !(await this.gateway.verifyWebhookSignature(rawBody, signature, webhookShopId))
    ) {
      throw new ForbiddenException('Invalid Razorpay webhook signature.');
    }

    const eventType = String(payload.event || 'unknown');
    const refundEntity = (
      (payload.payload as { refund?: { entity?: Record<string, unknown> } })
        ?.refund?.entity || {}
    );
    const gatewayOrderId = String(paymentEntity.order_id || '');
    const gatewayPaymentId = String(paymentEntity.id || '');
    const eventId =
      String(payload.event_id || '') ||
      `${eventType}:${gatewayPaymentId || refundEntity.id || crypto.createHash('sha256').update(rawBody).digest('hex').slice(0, 16)}`;

    const ins = await this.db.query(
      `INSERT INTO payment_gateway_events (provider, event_id, event_type, payload)
       VALUES ('razorpay', $1, $2, $3::jsonb)
       ON CONFLICT (event_id) DO NOTHING
       RETURNING id`,
      [eventId, eventType, JSON.stringify(payload)],
    );
    if (ins.rowCount === 0) {
      return { ok: true, duplicate: true };
    }

    if (['payment.captured', 'order.paid'].includes(eventType) && gatewayOrderId && gatewayPaymentId) {
      const notes = (paymentEntity.notes as Record<string, string>) || {};

      if (notes.kind === 'shop_subscription' && notes.shopId) {
        const subRes = await this.db.query<{
          id: string;
          current_period_end: string | null;
          monthly_price_inr: string;
        }>(
          `SELECT id, current_period_end, monthly_price_inr FROM subscriptions WHERE shop_id = $1`,
          [notes.shopId],
        );
        if (subRes.rowCount && subRes.rowCount > 0) {
          const existingPay = await this.db.query(
            `SELECT 1 FROM subscription_payments WHERE gateway_payment_id = $1`,
            [gatewayPaymentId],
          );
          if (!existingPay.rowCount || existingPay.rowCount === 0) {
            const sub = subRes.rows[0];
            const amountInr = Number(sub.monthly_price_inr || 199);
            const startFrom =
              sub.current_period_end && new Date(sub.current_period_end) > new Date()
                ? new Date(sub.current_period_end)
                : new Date();
            const periodEnd = new Date(startFrom);
            periodEnd.setDate(periodEnd.getDate() + 30);

            await this.db.withTransaction(async (client) => {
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
                  provider_name, gateway_order_id, gateway_payment_id, period_start, period_end
                ) VALUES ($1, $2, $3, 'paid', $4, 'razorpay', $5, $4, $6, $7)`,
                [
                  sub.id,
                  notes.shopId,
                  amountInr,
                  gatewayPaymentId,
                  gatewayOrderId,
                  startFrom.toISOString(),
                  periodEnd.toISOString(),
                ],
              );
              await client.query(
                `UPDATE shops SET status = 'active', updated_at = NOW() WHERE id = $1 AND status = 'suspended'`,
                [notes.shopId],
              );
            });
          }
        }
      } else {
        const ordRes = await this.db.query<{
          id: string;
          order_code: string;
          shop_id: string;
          acceptance_mode: string;
          status: string;
          payment_status: string;
          total_amount: string;
        }>(
          `SELECT o.id, o.order_code, o.shop_id, s.acceptance_mode, o.status, o.payment_status, o.total_amount
           FROM payments p
           JOIN orders o ON o.id = p.order_id
           JOIN shops s ON s.id = o.shop_id
           WHERE p.gateway_order_id = $1`,
          [gatewayOrderId],
        );
        if (ordRes.rowCount && ordRes.rowCount > 0 && ordRes.rows[0].payment_status !== 'verified') {
          const ord = ordRes.rows[0];
          await this.markOrderRazorpayVerified({
            orderId: ord.id,
            orderCode: ord.order_code,
            shopId: ord.shop_id,
            acceptanceMode: ord.acceptance_mode,
            orderStatus: ord.status,
            totalAmount: Number(ord.total_amount),
            gatewayOrderId,
            gatewayPaymentId,
            signature: null,
            provider: 'razorpay',
            source: 'webhook',
          });
        }
      }
    }

    return { ok: true, eventId, eventType };
  }

  async handleCashfreeWebhook(
    rawBody: Buffer | string,
    signature: string | undefined,
    timestamp: string | undefined,
    payload: Record<string, unknown>,
  ) {
    const dataObj = (payload.data as Record<string, unknown>) || {};
    const orderObj = (dataObj.order as Record<string, unknown>) || {};
    const paymentObj = (dataObj.payment as Record<string, unknown>) || {};
    const tags = (orderObj.order_tags as Record<string, string>) || {};
    const webhookShopId =
      tags.kind === 'customer_order' && tags.shopId ? tags.shopId : undefined;

    if (
      !(await this.gateway.verifyCashfreeWebhookSignature(
        rawBody,
        signature,
        timestamp,
        webhookShopId,
      ))
    ) {
      throw new ForbiddenException('Invalid Cashfree webhook signature.');
    }

    const eventType = String(payload.type || payload.event || 'unknown');
    const gatewayOrderId = String(orderObj.order_id || '');
    const gatewayPaymentId = String(paymentObj.cf_payment_id || '');
    const eventId = `cf:${eventType}:${gatewayPaymentId || gatewayOrderId || crypto.createHash('sha256').update(rawBody).digest('hex').slice(0, 16)}`;

    const ins = await this.db.query(
      `INSERT INTO payment_gateway_events (provider, event_id, event_type, payload)
       VALUES ('cashfree', $1, $2, $3::jsonb)
       ON CONFLICT (event_id) DO NOTHING
       RETURNING id`,
      [eventId, eventType, JSON.stringify(payload)],
    );
    if (ins.rowCount === 0) {
      return { ok: true, duplicate: true };
    }

    if (
      eventType === 'PAYMENT_SUCCESS_WEBHOOK' &&
      paymentObj.payment_status === 'SUCCESS' &&
      gatewayOrderId &&
      gatewayPaymentId
    ) {
      if (tags.kind === 'shop_subscription' && tags.shopId) {
        const subRes = await this.db.query<{
          id: string;
          current_period_end: string | null;
          monthly_price_inr: string;
        }>(
          `SELECT id, current_period_end, monthly_price_inr FROM subscriptions WHERE shop_id = $1`,
          [tags.shopId],
        );
        if (subRes.rowCount && subRes.rowCount > 0) {
          const existingPay = await this.db.query(
            `SELECT 1 FROM subscription_payments WHERE gateway_payment_id = $1`,
            [gatewayPaymentId],
          );
          if (!existingPay.rowCount || existingPay.rowCount === 0) {
            const sub = subRes.rows[0];
            const amountInr = Number(sub.monthly_price_inr || 199);
            const startFrom =
              sub.current_period_end && new Date(sub.current_period_end) > new Date()
                ? new Date(sub.current_period_end)
                : new Date();
            const periodEnd = new Date(startFrom);
            periodEnd.setDate(periodEnd.getDate() + 30);

            await this.db.withTransaction(async (client) => {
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
                  provider_name, gateway_order_id, gateway_payment_id, period_start, period_end
                ) VALUES ($1, $2, $3, 'paid', $4, 'cashfree', $5, $4, $6, $7)`,
                [
                  sub.id,
                  tags.shopId,
                  amountInr,
                  gatewayPaymentId,
                  gatewayOrderId,
                  startFrom.toISOString(),
                  periodEnd.toISOString(),
                ],
              );
              await client.query(
                `UPDATE shops SET status = 'active', updated_at = NOW() WHERE id = $1 AND status = 'suspended'`,
                [tags.shopId],
              );
            });
          }
        }
      } else {
        const ordRes = await this.db.query<{
          id: string;
          order_code: string;
          shop_id: string;
          acceptance_mode: string;
          status: string;
          payment_status: string;
          total_amount: string;
        }>(
          `SELECT o.id, o.order_code, o.shop_id, s.acceptance_mode, o.status, o.payment_status, o.total_amount
           FROM payments p
           JOIN orders o ON o.id = p.order_id
           JOIN shops s ON s.id = o.shop_id
           WHERE p.gateway_order_id = $1`,
          [gatewayOrderId],
        );
        if (ordRes.rowCount && ordRes.rowCount > 0 && ordRes.rows[0].payment_status !== 'verified') {
          const ord = ordRes.rows[0];
          await this.markOrderRazorpayVerified({
            orderId: ord.id,
            orderCode: ord.order_code,
            shopId: ord.shop_id,
            acceptanceMode: ord.acceptance_mode,
            orderStatus: ord.status,
            totalAmount: Number(ord.total_amount),
            gatewayOrderId,
            gatewayPaymentId,
            signature: null,
            provider: 'cashfree',
            source: 'webhook',
          });
        }
      }
    }

    return { ok: true, eventId, eventType };
  }

  async handlePhonePeWebhook(
    authorizationHeader: string | undefined,
    body: Record<string, unknown>,
  ) {
    const payloadObj = (body.payload as Record<string, unknown>) || body;
    const metaInfo = (payloadObj.metaInfo as Record<string, string>) || {};
    const webhookShopId =
      metaInfo.udf1 === 'customer_order' && metaInfo.udf2
        ? metaInfo.udf2
        : undefined;

    if (
      !(await this.gateway.verifyPhonePeWebhookAuthorization(
        authorizationHeader,
        webhookShopId,
      ))
    ) {
      throw new ForbiddenException('Invalid PhonePe webhook authorization.');
    }

    const eventType = String(body.event || 'unknown');
    const gatewayOrderId = String(payloadObj.merchantOrderId || '');
    const details = Array.isArray(payloadObj.paymentDetails)
      ? (payloadObj.paymentDetails as Array<{ transactionId?: string; state?: string }>)
      : [];
    const paidDetail = details.find((d) => d.state === 'COMPLETED');
    const gatewayPaymentId = String(
      paidDetail?.transactionId || payloadObj.orderId || '',
    );
    const eventId = `pp:${eventType}:${gatewayPaymentId || gatewayOrderId || crypto.randomBytes(6).toString('hex')}`;

    const ins = await this.db.query(
      `INSERT INTO payment_gateway_events (provider, event_id, event_type, payload)
       VALUES ('phonepe', $1, $2, $3::jsonb)
       ON CONFLICT (event_id) DO NOTHING
       RETURNING id`,
      [eventId, eventType, JSON.stringify(body)],
    );
    if (ins.rowCount === 0) {
      return { ok: true, duplicate: true };
    }

    if (
      eventType === 'checkout.order.completed' &&
      payloadObj.state === 'COMPLETED' &&
      gatewayOrderId &&
      gatewayPaymentId
    ) {
      if (metaInfo.udf1 === 'shop_subscription' && metaInfo.udf2) {
        const shopId = metaInfo.udf2;
        const subRes = await this.db.query<{
          id: string;
          current_period_end: string | null;
          monthly_price_inr: string;
        }>(
          `SELECT id, current_period_end, monthly_price_inr FROM subscriptions WHERE shop_id = $1`,
          [shopId],
        );
        if (subRes.rowCount && subRes.rowCount > 0) {
          const existingPay = await this.db.query(
            `SELECT 1 FROM subscription_payments WHERE gateway_payment_id = $1`,
            [gatewayPaymentId],
          );
          if (!existingPay.rowCount || existingPay.rowCount === 0) {
            const sub = subRes.rows[0];
            const amountInr = Number(sub.monthly_price_inr || 199);
            const startFrom =
              sub.current_period_end && new Date(sub.current_period_end) > new Date()
                ? new Date(sub.current_period_end)
                : new Date();
            const periodEnd = new Date(startFrom);
            periodEnd.setDate(periodEnd.getDate() + 30);

            await this.db.withTransaction(async (client) => {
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
                  provider_name, gateway_order_id, gateway_payment_id, period_start, period_end
                ) VALUES ($1, $2, $3, 'paid', $4, 'phonepe', $5, $4, $6, $7)`,
                [
                  sub.id,
                  shopId,
                  amountInr,
                  gatewayPaymentId,
                  gatewayOrderId,
                  startFrom.toISOString(),
                  periodEnd.toISOString(),
                ],
              );
              await client.query(
                `UPDATE shops SET status = 'active', updated_at = NOW() WHERE id = $1 AND status = 'suspended'`,
                [shopId],
              );
            });
          }
        }
      } else {
        const ordRes = await this.db.query<{
          id: string;
          order_code: string;
          shop_id: string;
          acceptance_mode: string;
          status: string;
          payment_status: string;
          total_amount: string;
        }>(
          `SELECT o.id, o.order_code, o.shop_id, s.acceptance_mode, o.status, o.payment_status, o.total_amount
           FROM payments p
           JOIN orders o ON o.id = p.order_id
           JOIN shops s ON s.id = o.shop_id
           WHERE p.gateway_order_id = $1`,
          [gatewayOrderId],
        );
        if (ordRes.rowCount && ordRes.rowCount > 0 && ordRes.rows[0].payment_status !== 'verified') {
          const ord = ordRes.rows[0];
          await this.markOrderRazorpayVerified({
            orderId: ord.id,
            orderCode: ord.order_code,
            shopId: ord.shop_id,
            acceptanceMode: ord.acceptance_mode,
            orderStatus: ord.status,
            totalAmount: Number(ord.total_amount),
            gatewayOrderId,
            gatewayPaymentId,
            signature: null,
            provider: 'phonepe',
            source: 'webhook',
          });
        }
      }
    }

    return { ok: true, eventId, eventType };
  }

  async handlePaytmWebhook(body: Record<string, unknown>) {
    const payloadBody = (body.body as Record<string, unknown>) || body;
    const gatewayOrderId = String(
      payloadBody.orderId || payloadBody.ORDERID || '',
    );
    const gatewayPaymentId = String(
      payloadBody.txnId || payloadBody.TXNID || '',
    );
    const statusStr = String(
      (payloadBody.resultInfo as { resultStatus?: string })?.resultStatus ||
        payloadBody.STATUS ||
        '',
    );

    let webhookShopId: string | undefined;
    if (gatewayOrderId) {
      const lookup = await this.db.query<{ shop_id: string }>(
        `SELECT o.shop_id
         FROM payments p
         JOIN orders o ON o.id = p.order_id
         WHERE p.gateway_order_id = $1
         LIMIT 1`,
        [gatewayOrderId],
      );
      webhookShopId = lookup.rows[0]?.shop_id;
    }

    if (!(await this.gateway.verifyPaytmWebhookChecksum(body, webhookShopId))) {
      throw new ForbiddenException('Invalid Paytm webhook checksum.');
    }

    const eventType = statusStr || 'PAYTM_WEBHOOK';
    const eventId = `ptm:${eventType}:${gatewayPaymentId || gatewayOrderId || crypto.randomBytes(6).toString('hex')}`;

    const ins = await this.db.query(
      `INSERT INTO payment_gateway_events (provider, event_id, event_type, payload)
       VALUES ('paytm', $1, $2, $3::jsonb)
       ON CONFLICT (event_id) DO NOTHING
       RETURNING id`,
      [eventId, eventType, JSON.stringify(body)],
    );
    if (ins.rowCount === 0) {
      return { ok: true, duplicate: true };
    }

    if (statusStr === 'TXN_SUCCESS' && gatewayOrderId && gatewayPaymentId) {
      const extendInfo = (payloadBody.extendInfo as Record<string, string>) || {};
      const udf1 = extendInfo.udf1 || String(payloadBody.UDF_1 || '');
      const udf2 = extendInfo.udf2 || String(payloadBody.UDF_2 || '');

      if (udf1 === 'shop_subscription' && udf2) {
        const subRes = await this.db.query<{
          id: string;
          current_period_end: string | null;
          monthly_price_inr: string;
        }>(
          `SELECT id, current_period_end, monthly_price_inr FROM subscriptions WHERE shop_id = $1`,
          [udf2],
        );
        if (subRes.rowCount && subRes.rowCount > 0) {
          const existingPay = await this.db.query(
            `SELECT 1 FROM subscription_payments WHERE gateway_payment_id = $1`,
            [gatewayPaymentId],
          );
          if (!existingPay.rowCount || existingPay.rowCount === 0) {
            const sub = subRes.rows[0];
            const amountInr = Number(sub.monthly_price_inr || 199);
            const startFrom =
              sub.current_period_end && new Date(sub.current_period_end) > new Date()
                ? new Date(sub.current_period_end)
                : new Date();
            const periodEnd = new Date(startFrom);
            periodEnd.setDate(periodEnd.getDate() + 30);

            await this.db.withTransaction(async (client) => {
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
                  provider_name, gateway_order_id, gateway_payment_id, period_start, period_end
                ) VALUES ($1, $2, $3, 'paid', $4, 'paytm', $5, $4, $6, $7)`,
                [
                  sub.id,
                  udf2,
                  amountInr,
                  gatewayPaymentId,
                  gatewayOrderId,
                  startFrom.toISOString(),
                  periodEnd.toISOString(),
                ],
              );
              await client.query(
                `UPDATE shops SET status = 'active', updated_at = NOW() WHERE id = $1 AND status = 'suspended'`,
                [udf2],
              );
            });
          }
        }
      } else {
        const ordRes = await this.db.query<{
          id: string;
          order_code: string;
          shop_id: string;
          acceptance_mode: string;
          status: string;
          payment_status: string;
          total_amount: string;
        }>(
          `SELECT o.id, o.order_code, o.shop_id, s.acceptance_mode, o.status, o.payment_status, o.total_amount
           FROM payments p
           JOIN orders o ON o.id = p.order_id
           JOIN shops s ON s.id = o.shop_id
           WHERE p.gateway_order_id = $1`,
          [gatewayOrderId],
        );
        if (ordRes.rowCount && ordRes.rowCount > 0 && ordRes.rows[0].payment_status !== 'verified') {
          const ord = ordRes.rows[0];
          await this.markOrderRazorpayVerified({
            orderId: ord.id,
            orderCode: ord.order_code,
            shopId: ord.shop_id,
            acceptanceMode: ord.acceptance_mode,
            orderStatus: ord.status,
            totalAmount: Number(ord.total_amount),
            gatewayOrderId,
            gatewayPaymentId,
            signature: null,
            provider: 'paytm',
            source: 'webhook',
          });
        }
      }
    }

    return { ok: true, eventId, eventType };
  }

  /**
   * Customer reports they paid via static UPI QR.
   * NEVER marks payment as verified—only sets verification_status = 'reported'.
   */
  async reportUpiPaymentByToken(
    trackingToken: string,
    customerReference?: string,
  ) {
    const tokenHash = this.crypto.hashToken(trackingToken);
    const orderRes = await this.db.query<{
      id: string;
      order_code: string;
      shop_id: string;
      payment_method: string;
      payment_status: string;
      status: string;
      total_amount: string;
    }>(
      `SELECT id, order_code, shop_id, payment_method, payment_status, status, total_amount
       FROM orders
       WHERE tracking_token_hash = $1`,
      [tokenHash],
    );

    if (orderRes.rowCount === 0) {
      throw new NotFoundException('Order not found for this tracking token.');
    }

    const order = orderRes.rows[0];
    if (order.payment_method !== 'upi') {
      throw new BadRequestException('This order is configured for cash payment.');
    }
    if (order.payment_status === 'verified') {
      throw new BadRequestException('Payment is already verified.');
    }
    if (['rejected', 'cancelled', 'expired'].includes(order.status)) {
      throw new BadRequestException('Cannot report payment for a closed order.');
    }

    const cleanRef = customerReference?.trim().slice(0, 100) || null;

    await this.db.withTransaction(async (client) => {
      await client.query(
        `UPDATE payments
         SET verification_status = 'reported',
             customer_reference = COALESCE($2, customer_reference),
             payment_timestamp = NOW(),
             updated_at = NOW()
         WHERE order_id = $1`,
        [order.id, cleanRef],
      );

      await client.query(
        `UPDATE orders
         SET payment_status = 'reported',
             updated_at = NOW()
         WHERE id = $1`,
        [order.id],
      );
    });

    await Promise.all([
      this.notifications.notifyShop({
        shopId: order.shop_id,
        orderId: order.id,
        severity: 'success',
        title: `UPI Payment Reported — ${order.order_code}`,
        body: `Customer reported ₹${Number(order.total_amount).toFixed(2)} via UPI${cleanRef ? ` (Ref: ${cleanRef})` : ''}. Verify receipt in your UPI app to queue print.`,
        event: 'order.updated',
        payload: {
          orderId: order.id,
          orderCode: order.order_code,
          paymentStatus: 'reported',
          customerReference: cleanRef,
        },
      }),
      this.notifications.notifyOrder({
        shopId: order.shop_id,
        orderId: order.id,
        orderCode: order.order_code,
        title: 'Payment Recorded',
        body: 'UPI payment reference saved.',
        event: 'order.updated',
        payload: {
          paymentStatus: 'reported',
        },
      }),
    ]);

    await this.audit.log({
      actorType: 'customer_guest',
      shopId: order.shop_id,
      action: 'payment.upi_reported',
      resourceType: 'order',
      resourceId: order.id,
      metadata: { hasReference: Boolean(cleanRef) },
    });

    return {
      orderCode: order.order_code,
      paymentStatus: 'reported',
      message:
        'Payment reported. The shopkeeper will verify receipt in their UPI account before printing.',
    };
  }

  /**
   * Shopkeeper manually verifies or rejects a UPI payment.
   */
  async verifyUpiPayment(
    shopId: string,
    orderId: string,
    actorId: string,
    actorRole: 'shopkeeper' | 'staff',
    decision: 'verified' | 'rejected',
    note?: string,
  ) {
    const res = await this.db.query<{
      id: string;
      order_code: string;
      status: string;
      payment_method: string;
      total_amount: string;
      acceptance_mode: string;
    }>(
      `SELECT o.id, o.order_code, o.status, o.payment_method, o.total_amount, s.acceptance_mode
       FROM orders o
       JOIN shops s ON s.id = o.shop_id
       WHERE o.id = $1 AND o.shop_id = $2`,
      [orderId, shopId],
    );

    if (res.rowCount === 0) {
      throw new NotFoundException('Order not found for this shop.');
    }
    const order = res.rows[0];
    if (order.payment_method !== 'upi') {
      throw new BadRequestException('Only UPI orders use UPI verification.');
    }

    const nextPaymentStatus = decision === 'verified' ? 'verified' : 'rejected';

    await this.db.withTransaction(async (client) => {
      await client.query(
        `UPDATE payments
         SET verification_status = $2,
             verification_timestamp = NOW(),
             verified_by_user_id = $3,
             verification_note = $4,
             updated_at = NOW()
         WHERE order_id = $1`,
        [orderId, nextPaymentStatus, actorId, note?.trim() || null],
      );

      await client.query(
        `UPDATE orders
         SET payment_status = $2::varchar,
             status = CASE
               WHEN $2::varchar = 'rejected' AND status = 'awaiting_payment_verification' THEN 'payment_pending'
               ELSE status
             END,
             updated_at = NOW()
         WHERE id = $1`,
        [orderId, nextPaymentStatus],
      );
    });

    // Move verified UPI order straight into the printing queue
    let autoAccepted = false;
    if (
      decision === 'verified' &&
      ['pending', 'awaiting_payment_verification', 'payment_pending'].includes(
        order.status,
      )
    ) {
      await this.db.query(
        `UPDATE orders
         SET status = 'accepted',
             acceptance_mode = COALESCE(acceptance_mode, 'auto'),
             accepted_at = COALESCE(accepted_at, NOW()),
             updated_at = NOW()
         WHERE id = $1`,
        [orderId],
      );
      await this.printers.enqueueForOrder(orderId, shopId);
      autoAccepted = true;
    }

    await this.notifications.notifyOrder({
      shopId,
      orderId,
      orderCode: order.order_code,
      title:
        decision === 'verified'
          ? 'Payment Verified'
          : 'UPI Payment Not Received',
      body:
        decision === 'verified'
          ? autoAccepted
            ? 'Payment verified and your order is queued for printing.'
            : 'Shopkeeper verified your UPI payment.'
          : note?.trim() ||
            'Shopkeeper marked the UPI payment as unpaid. Please check your UPI app or pay at the counter.',
      event: 'order.updated',
      payload: {
        paymentStatus: nextPaymentStatus,
        autoAccepted,
      },
    });

    await this.audit.log({
      actorType: actorRole,
      actorId,
      shopId,
      action: `payment.${nextPaymentStatus}`,
      resourceType: 'order',
      resourceId: orderId,
    });

    return { ok: true, paymentStatus: nextPaymentStatus, autoAccepted };
  }

  async markCashPaid(
    shopId: string,
    orderId: string,
    actorId: string,
    actorRole: 'shopkeeper' | 'staff',
    note?: string,
  ) {
    const res = await this.db.query<{
      id: string;
      order_code: string;
      payment_method: string;
      status: string;
      cash_policy: string;
      acceptance_mode: string;
    }>(
      `SELECT o.id, o.order_code, o.payment_method, o.status, s.cash_policy, s.acceptance_mode
       FROM orders o
       JOIN shops s ON s.id = o.shop_id
       WHERE o.id = $1 AND o.shop_id = $2`,
      [orderId, shopId],
    );

    if (res.rowCount === 0) {
      throw new NotFoundException('Order not found.');
    }
    const order = res.rows[0];
    if (order.payment_method !== 'cash') {
      throw new BadRequestException('Order payment method is not cash.');
    }

    await this.db.withTransaction(async (client) => {
      await client.query(
        `UPDATE payments
         SET verification_status = 'verified',
             payment_timestamp = COALESCE(payment_timestamp, NOW()),
             verification_timestamp = NOW(),
             verified_by_user_id = $2,
             verification_note = $3,
             updated_at = NOW()
         WHERE order_id = $1`,
        [orderId, actorId, note?.trim() || 'Cash received at shop counter'],
      );
      await client.query(
        `UPDATE orders SET payment_status = 'verified', updated_at = NOW() WHERE id = $1`,
        [orderId],
      );
    });

    if (
      order.acceptance_mode === 'auto' &&
      ['pending', 'payment_pending'].includes(order.status)
    ) {
      await this.db.query(
        `UPDATE orders SET status = 'accepted', acceptance_mode = 'auto', accepted_at = NOW(), updated_at = NOW() WHERE id = $1`,
        [orderId],
      );
      await this.printers.enqueueForOrder(orderId, shopId);
    }

    await this.audit.log({
      actorType: actorRole,
      actorId,
      shopId,
      action: 'payment.cash_collected',
      resourceType: 'order',
      resourceId: orderId,
    });

    return { ok: true, paymentStatus: 'verified' };
  }

  async markRefundCompleted(
    shopId: string,
    orderId: string,
    actorId: string,
    note?: string,
  ) {
    const res = await this.db.query<{ id: string; order_code: string; payment_status: string }>(
      `SELECT id, order_code, payment_status FROM orders WHERE id = $1 AND shop_id = $2`,
      [orderId, shopId],
    );
    if (res.rowCount === 0) {
      throw new NotFoundException('Order not found.');
    }
    if (res.rows[0].payment_status !== 'refund_pending') {
      throw new BadRequestException('Order is not awaiting a refund.');
    }

    await this.db.withTransaction(async (client) => {
      await client.query(
        `UPDATE payments
         SET verification_status = 'refunded',
             verification_note = COALESCE($2, verification_note),
             updated_at = NOW()
         WHERE order_id = $1`,
        [orderId, note?.trim() || 'Manual refund settled with customer'],
      );
      await client.query(
        `UPDATE orders SET payment_status = 'refunded', updated_at = NOW() WHERE id = $1`,
        [orderId],
      );
    });

    await this.notifications.notifyOrder({
      shopId,
      orderId,
      orderCode: res.rows[0].order_code,
      title: 'Refund Marked Settled',
      body: 'The shopkeeper recorded your manual refund as settled.',
      event: 'order.updated',
      payload: { paymentStatus: 'refunded' },
    });

    return { ok: true, paymentStatus: 'refunded' };
  }

  async listShopPayments(shopId: string) {
    const res = await this.db.query(
      `SELECT p.*, o.order_code, o.customer_label, o.status AS order_status,
              u.full_name AS verified_by_name
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       LEFT JOIN shop_users u ON u.id = p.verified_by_user_id
       WHERE p.shop_id = $1
       ORDER BY p.created_at DESC
       LIMIT 150`,
      [shopId],
    );
    return res.rows;
  }

  createManualRefundInstructions(amount: number, ref?: string | null): string {
    return this.defaultProvider.createRefundInstructions(amount, ref);
  }
}
