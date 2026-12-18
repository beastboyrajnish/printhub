import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { CryptoService } from '../security/crypto.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuditService } from '../security/audit.service';
import { PrintersService } from '../printers/printers.service';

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
  private readonly defaultProvider: PaymentProviderAdapter =
    new StaticUpiQrAdapter();

  constructor(
    private readonly db: DatabaseService,
    private readonly crypto: CryptoService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly printers: PrintersService,
  ) {}

  getProviderInfo() {
    return {
      providerName: this.defaultProvider.providerName,
      supportsAutomaticVerification:
        this.defaultProvider.supportsAutomaticVerification,
      supportsAutomaticRefund: this.defaultProvider.supportsAutomaticRefund,
    };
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
             status = CASE WHEN status IN ('pending', 'payment_pending') THEN 'awaiting_payment_verification' ELSE status END,
             updated_at = NOW()
         WHERE id = $1`,
        [order.id],
      );
    });

    await this.notifications.notifyShop({
      shopId: order.shop_id,
      orderId: order.id,
      severity: 'info',
      title: `UPI Payment Reported — ${order.order_code}`,
      body: `Customer reported ₹${Number(order.total_amount).toFixed(2)} UPI payment${cleanRef ? ` (Ref: ${cleanRef})` : ''}. Verify in your UPI app before printing.`,
      event: 'payment.reported',
      payload: {
        orderId: order.id,
        orderCode: order.order_code,
        amount: Number(order.total_amount),
        customerReference: cleanRef,
      },
    });

    await this.notifications.notifyOrder({
      shopId: order.shop_id,
      orderId: order.id,
      orderCode: order.order_code,
      title: 'Payment Reported',
      body: 'Awaiting manual verification by the shopkeeper.',
      event: 'order.updated',
      payload: {
        status: 'awaiting_payment_verification',
        paymentStatus: 'reported',
      },
    });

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

    // If auto-accept is enabled and payment is now verified, safely accept & enqueue!
    let autoAccepted = false;
    if (
      decision === 'verified' &&
      order.acceptance_mode === 'auto' &&
      ['pending', 'awaiting_payment_verification', 'payment_pending'].includes(
        order.status,
      )
    ) {
      await this.db.query(
        `UPDATE orders SET status = 'accepted', acceptance_mode = 'auto', accepted_at = NOW(), updated_at = NOW() WHERE id = $1`,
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
