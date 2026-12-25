import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { getEnvConfig } from '../common/config/env';

export type RazorpayGatewayMode =
  | 'live'
  | 'test_key'
  | 'simulator'
  | 'unconfigured';

export interface RazorpayGatewayStatus {
  provider: 'razorpay';
  configured: boolean;
  available: boolean;
  mode: RazorpayGatewayMode;
  keyId: string | null;
  webhookConfigured: boolean;
  supportsAutomaticVerification: boolean;
  supportsAutomaticRefund: boolean;
}

@Injectable()
export class RazorpayGatewayService {
  private readonly logger = new Logger(RazorpayGatewayService.name);
  private readonly env = getEnvConfig();
  private readonly simulatorSecret =
    'printhub_sim_' +
    crypto
      .createHash('sha256')
      .update(this.env.fileSigningSecret)
      .digest('hex')
      .slice(0, 24);

  getStatus(): RazorpayGatewayStatus {
    const hasKeys = Boolean(
      this.env.razorpayKeyId && this.env.razorpayKeySecret,
    );
    let mode: RazorpayGatewayMode = 'unconfigured';
    if (hasKeys) {
      mode = this.env.razorpayKeyId!.startsWith('rzp_test_')
        ? 'test_key'
        : 'live';
    } else if (this.env.razorpaySimulatedCheckout) {
      mode = 'simulator';
    }

    return {
      provider: 'razorpay',
      configured: hasKeys,
      available: hasKeys || this.env.razorpaySimulatedCheckout,
      mode,
      keyId: hasKeys ? this.env.razorpayKeyId! : null,
      webhookConfigured: Boolean(this.env.razorpayWebhookSecret),
      supportsAutomaticVerification: hasKeys || this.env.razorpaySimulatedCheckout,
      supportsAutomaticRefund: hasKeys || this.env.razorpaySimulatedCheckout,
    };
  }

  private getAuthHeader(): string {
    const creds = Buffer.from(
      `${this.env.razorpayKeyId}:${this.env.razorpayKeySecret}`,
    ).toString('base64');
    return `Basic ${creds}`;
  }

  async createOrder(params: {
    amountInr: number;
    receipt: string;
    notes?: Record<string, string>;
  }): Promise<{
    gatewayOrderId: string;
    amountPaise: number;
    currency: 'INR';
    keyId: string | null;
    isSimulated: boolean;
    mode: RazorpayGatewayMode;
  }> {
    const status = this.getStatus();
    const amountPaise = Math.max(100, Math.round(params.amountInr * 100));

    if (!status.configured) {
      if (!this.env.razorpaySimulatedCheckout) {
        throw new ServiceUnavailableException(
          'Automatic online payments are not activated yet. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in server environment variables.',
        );
      }
      return {
        gatewayOrderId: `order_sim_${crypto.randomBytes(8).toString('hex')}`,
        amountPaise,
        currency: 'INR',
        keyId: 'rzp_test_simulator',
        isSimulated: true,
        mode: 'simulator',
      };
    }

    const res = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: this.getAuthHeader(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: amountPaise,
        currency: 'INR',
        receipt: params.receipt.slice(0, 40),
        notes: params.notes || {},
      }),
    });

    const body = (await res.json().catch(() => ({}))) as {
      id?: string;
      amount?: number;
      error?: { description?: string };
    };
    if (!res.ok || !body.id) {
      this.logger.error(
        `Razorpay createOrder failed (${res.status}): ${JSON.stringify(body)}`,
      );
      throw new ServiceUnavailableException(
        body.error?.description || 'Failed to initiate Razorpay checkout order.',
      );
    }

    return {
      gatewayOrderId: body.id,
      amountPaise: body.amount ?? amountPaise,
      currency: 'INR',
      keyId: this.env.razorpayKeyId!,
      isSimulated: false,
      mode: status.mode,
    };
  }

  /**
   * Computes an HMAC-SHA256 signature for simulated checkout verification tests.
   */
  signSimulatedCheckout(gatewayOrderId: string, gatewayPaymentId: string): string {
    return crypto
      .createHmac('sha256', this.simulatorSecret)
      .update(`${gatewayOrderId}|${gatewayPaymentId}`)
      .digest('hex');
  }

  verifyCheckoutSignature(params: {
    gatewayOrderId: string;
    gatewayPaymentId: string;
    signature: string;
  }): boolean {
    if (
      !params.gatewayOrderId ||
      !params.gatewayPaymentId ||
      !params.signature
    ) {
      return false;
    }

    const isSimOrder = params.gatewayOrderId.startsWith('order_sim_');
    let secret: string | undefined;
    if (isSimOrder) {
      if (!this.env.razorpaySimulatedCheckout) return false;
      secret = this.simulatorSecret;
    } else {
      secret = this.env.razorpayKeySecret;
    }

    if (!secret) return false;

    const expected = crypto
      .createHmac('sha256', secret)
      .update(`${params.gatewayOrderId}|${params.gatewayPaymentId}`)
      .digest('hex');

    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(params.signature.trim(), 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  verifyWebhookSignature(rawBody: Buffer | string, signature: string): boolean {
    const secret =
      this.env.razorpayWebhookSecret ||
      (this.env.razorpaySimulatedCheckout ? this.simulatorSecret : undefined);
    if (!secret || !signature) return false;

    const expected = crypto
      .createHmac('sha256', secret)
      .update(rawBody)
      .digest('hex');

    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(signature.trim(), 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  async createRefund(params: {
    gatewayPaymentId: string;
    amountInr: number;
    notes?: Record<string, string>;
  }): Promise<{
    refundId: string;
    status: string;
    isSimulated: boolean;
  }> {
    if (params.gatewayPaymentId.startsWith('pay_sim_')) {
      if (!this.env.razorpaySimulatedCheckout) {
        throw new ServiceUnavailableException('Simulator mode is disabled.');
      }
      return {
        refundId: `rfnd_sim_${crypto.randomBytes(6).toString('hex')}`,
        status: 'processed',
        isSimulated: true,
      };
    }

    if (!this.env.razorpayKeyId || !this.env.razorpayKeySecret) {
      throw new ServiceUnavailableException(
        'Razorpay API keys are required to execute an automatic refund.',
      );
    }

    const res = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(params.gatewayPaymentId)}/refund`,
      {
        method: 'POST',
        headers: {
          Authorization: this.getAuthHeader(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: Math.max(100, Math.round(params.amountInr * 100)),
          notes: params.notes || {},
        }),
      },
    );

    const body = (await res.json().catch(() => ({}))) as {
      id?: string;
      status?: string;
      error?: { description?: string };
    };
    if (!res.ok || !body.id) {
      this.logger.error(
        `Razorpay refund failed (${res.status}): ${JSON.stringify(body)}`,
      );
      throw new ServiceUnavailableException(
        body.error?.description || 'Razorpay automatic refund failed.',
      );
    }

    return {
      refundId: body.id,
      status: body.status || 'processed',
      isSimulated: false,
    };
  }
}
