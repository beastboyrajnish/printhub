import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { getEnvConfig } from '../common/config/env';
import { DatabaseService } from '../database/database.service';
import { CryptoService } from '../security/crypto.service';

export type RazorpayGatewayMode =
  | 'live'
  | 'test_key'
  | 'simulator'
  | 'unconfigured';

export interface RazorpayGatewayStatus {
  provider: 'razorpay';
  configured: boolean;
  available: boolean;
  isEnabled: boolean;
  mode: RazorpayGatewayMode;
  source: 'shop' | 'platform' | 'env' | 'none';
  keyId: string | null;
  webhookConfigured: boolean;
  simulatorEnabled: boolean;
  supportsAutomaticVerification: boolean;
  supportsAutomaticRefund: boolean;
}

interface GatewayRow {
  id: string;
  scope: 'platform' | 'shop';
  shop_id: string | null;
  is_enabled: boolean;
  simulator_enabled: boolean;
  key_id: string | null;
  key_secret_enc: Buffer | null;
  key_secret_iv: string | null;
  key_secret_tag: string | null;
  webhook_secret_enc: Buffer | null;
  webhook_secret_iv: string | null;
  webhook_secret_tag: string | null;
  updated_at: string;
}

interface ResolvedGatewayCreds {
  status: RazorpayGatewayStatus;
  keySecret?: string;
  webhookSecret?: string;
}

@Injectable()
export class RazorpayGatewayService {
  private readonly logger = new Logger(RazorpayGatewayService.name);
  private readonly env = getEnvConfig();
  private readonly simulatorSecret: string;

  constructor(
    private readonly cryptoService: CryptoService,
    @Optional() private readonly db?: DatabaseService,
  ) {
    this.simulatorSecret =
      'printhub_sim_' +
      crypto
        .createHash('sha256')
        .update(this.env.fileSigningSecret)
        .digest('hex')
        .slice(0, 24);
  }

  private decryptOptional(
    buf: Buffer | null,
    iv: string | null,
    tag: string | null,
  ): string | undefined {
    if (!buf || !iv || !tag) return undefined;
    try {
      const raw = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
      return this.cryptoService.decryptBuffer(raw, iv, tag).toString('utf8');
    } catch {
      return undefined;
    }
  }

  private async loadRow(
    scope: 'platform' | 'shop',
    shopId?: string,
  ): Promise<GatewayRow | null> {
    if (!this.db) return null;
    try {
      const res =
        scope === 'platform'
          ? await this.db.query<GatewayRow>(
              `SELECT * FROM payment_gateway_configs WHERE scope = 'platform' LIMIT 1`,
            )
          : await this.db.query<GatewayRow>(
              `SELECT * FROM payment_gateway_configs WHERE scope = 'shop' AND shop_id = $1 LIMIT 1`,
              [shopId],
            );
      return res.rows[0] ?? null;
    } catch {
      return null;
    }
  }

  private async resolveCredentials(shopId?: string): Promise<ResolvedGatewayCreds> {
    const [shopRow, platformRow] = await Promise.all([
      shopId ? this.loadRow('shop', shopId) : Promise.resolve(null),
      this.loadRow('platform'),
    ]);

    // If a shop explicitly turned off Razorpay online checkout, honor that
    if (shopRow && !shopRow.is_enabled) {
      return {
        status: {
          provider: 'razorpay',
          configured: Boolean(shopRow.key_id && shopRow.key_secret_enc),
          available: false,
          isEnabled: false,
          mode: 'unconfigured',
          source: 'shop',
          keyId: shopRow.key_id || null,
          webhookConfigured: Boolean(shopRow.webhook_secret_enc),
          simulatorEnabled: Boolean(shopRow.simulator_enabled),
          supportsAutomaticVerification: false,
          supportsAutomaticRefund: false,
        },
      };
    }

    // 1. Shop-level Razorpay credentials (customer orders settle directly into shop's Razorpay)
    const shopSecret = shopRow
      ? this.decryptOptional(
          shopRow.key_secret_enc,
          shopRow.key_secret_iv,
          shopRow.key_secret_tag,
        )
      : undefined;
    const shopWebhook = shopRow
      ? this.decryptOptional(
          shopRow.webhook_secret_enc,
          shopRow.webhook_secret_iv,
          shopRow.webhook_secret_tag,
        )
      : undefined;

    if (shopRow?.key_id && shopSecret) {
      const mode: RazorpayGatewayMode = shopRow.key_id.startsWith('rzp_test_')
        ? 'test_key'
        : 'live';
      return {
        status: {
          provider: 'razorpay',
          configured: true,
          available: true,
          isEnabled: true,
          mode,
          source: 'shop',
          keyId: shopRow.key_id,
          webhookConfigured: Boolean(shopWebhook),
          simulatorEnabled: Boolean(shopRow.simulator_enabled),
          supportsAutomaticVerification: true,
          supportsAutomaticRefund: true,
        },
        keySecret: shopSecret,
        webhookSecret: shopWebhook,
      };
    }

    // 2. Platform-level DB credentials configured by Admin in /admin
    const platformSecret = platformRow
      ? this.decryptOptional(
          platformRow.key_secret_enc,
          platformRow.key_secret_iv,
          platformRow.key_secret_tag,
        )
      : undefined;
    const platformWebhook = platformRow
      ? this.decryptOptional(
          platformRow.webhook_secret_enc,
          platformRow.webhook_secret_iv,
          platformRow.webhook_secret_tag,
        )
      : undefined;

    if (platformRow && !platformRow.is_enabled && !shopId) {
      return {
        status: {
          provider: 'razorpay',
          configured: Boolean(platformRow.key_id && platformSecret),
          available: false,
          isEnabled: false,
          mode: 'unconfigured',
          source: 'platform',
          keyId: platformRow.key_id || null,
          webhookConfigured: Boolean(platformWebhook),
          simulatorEnabled: Boolean(platformRow.simulator_enabled),
          supportsAutomaticVerification: false,
          supportsAutomaticRefund: false,
        },
      };
    }

    if (platformRow?.key_id && platformSecret && platformRow.is_enabled) {
      const mode: RazorpayGatewayMode = platformRow.key_id.startsWith('rzp_test_')
        ? 'test_key'
        : 'live';
      return {
        status: {
          provider: 'razorpay',
          configured: true,
          available: true,
          isEnabled: true,
          mode,
          source: 'platform',
          keyId: platformRow.key_id,
          webhookConfigured: Boolean(platformWebhook),
          simulatorEnabled: Boolean(platformRow.simulator_enabled),
          supportsAutomaticVerification: true,
          supportsAutomaticRefund: true,
        },
        keySecret: platformSecret,
        webhookSecret: platformWebhook,
      };
    }

    // 3. Environment variable fallback
    const hasEnvKeys = Boolean(
      this.env.razorpayKeyId && this.env.razorpayKeySecret,
    );
    if (hasEnvKeys) {
      const mode: RazorpayGatewayMode = this.env.razorpayKeyId!.startsWith('rzp_test_')
        ? 'test_key'
        : 'live';
      return {
        status: {
          provider: 'razorpay',
          configured: true,
          available: true,
          isEnabled: true,
          mode,
          source: 'env',
          keyId: this.env.razorpayKeyId!,
          webhookConfigured: Boolean(this.env.razorpayWebhookSecret),
          simulatorEnabled: false,
          supportsAutomaticVerification: true,
          supportsAutomaticRefund: true,
        },
        keySecret: this.env.razorpayKeySecret,
        webhookSecret: this.env.razorpayWebhookSecret,
      };
    }

    // 4. Built-in Test Simulator toggle (from Shop row, Platform row, or dev/test env)
    const simActive =
      shopRow?.simulator_enabled ??
      platformRow?.simulator_enabled ??
      this.env.razorpaySimulatedCheckout;

    return {
      status: {
        provider: 'razorpay',
        configured: false,
        available: Boolean(simActive),
        isEnabled: shopRow ? shopRow.is_enabled : true,
        mode: simActive ? 'simulator' : 'unconfigured',
        source: shopRow ? 'shop' : platformRow ? 'platform' : 'none',
        keyId: null,
        webhookConfigured: Boolean(platformWebhook || this.env.razorpayWebhookSecret),
        simulatorEnabled: Boolean(simActive),
        supportsAutomaticVerification: Boolean(simActive),
        supportsAutomaticRefund: Boolean(simActive),
      },
    };
  }

  async getStatus(shopId?: string): Promise<RazorpayGatewayStatus> {
    const resolved = await this.resolveCredentials(shopId);
    return resolved.status;
  }

  async getOwnGatewayView(scope: 'platform' | 'shop', shopId?: string) {
    const row = await this.loadRow(scope, shopId);
    const effective = await this.getStatus(scope === 'shop' ? shopId : undefined);
    return {
      scope,
      isEnabled: row ? row.is_enabled : true,
      simulatorEnabled: row
        ? row.simulator_enabled
        : scope === 'platform'
          ? this.env.razorpaySimulatedCheckout
          : false,
      keyId: row?.key_id || null,
      hasKeySecret: Boolean(row?.key_secret_enc),
      hasWebhookSecret: Boolean(row?.webhook_secret_enc),
      updatedAt: row?.updated_at || null,
      effectiveStatus: effective,
    };
  }

  async saveConfig(params: {
    scope: 'platform' | 'shop';
    shopId?: string;
    actorId: string;
    isEnabled?: boolean;
    simulatorEnabled?: boolean;
    keyId?: string;
    keySecret?: string;
    webhookSecret?: string;
    clearKeys?: boolean;
  }) {
    if (!this.db) {
      throw new ServiceUnavailableException('Database unavailable.');
    }

    const existing = await this.loadRow(params.scope, params.shopId);
    const nextEnabled =
      typeof params.isEnabled === 'boolean'
        ? params.isEnabled
        : existing?.is_enabled ?? true;
    const nextSimulator =
      typeof params.simulatorEnabled === 'boolean'
        ? params.simulatorEnabled
        : existing?.simulator_enabled ?? false;

    let nextKeyId = existing?.key_id ?? null;
    let keySecretEnc = existing?.key_secret_enc ?? null;
    let keySecretIv = existing?.key_secret_iv ?? null;
    let keySecretTag = existing?.key_secret_tag ?? null;
    let webhookEnc = existing?.webhook_secret_enc ?? null;
    let webhookIv = existing?.webhook_secret_iv ?? null;
    let webhookTag = existing?.webhook_secret_tag ?? null;

    if (params.clearKeys) {
      nextKeyId = null;
      keySecretEnc = null;
      keySecretIv = null;
      keySecretTag = null;
      webhookEnc = null;
      webhookIv = null;
      webhookTag = null;
    } else {
      if (typeof params.keyId === 'string' && params.keyId.trim()) {
        const cleanId = params.keyId.trim();
        if (!cleanId.startsWith('rzp_')) {
          throw new BadRequestException(
            'Razorpay Key ID must start with "rzp_test_" or "rzp_live_".',
          );
        }
        nextKeyId = cleanId;
      }

      if (typeof params.keySecret === 'string' && params.keySecret.trim()) {
        const enc = this.cryptoService.encryptBuffer(
          Buffer.from(params.keySecret.trim(), 'utf8'),
        );
        keySecretEnc = enc.ciphertext;
        keySecretIv = enc.ivHex;
        keySecretTag = enc.authTagHex;
      }

      if (typeof params.webhookSecret === 'string' && params.webhookSecret.trim()) {
        const enc = this.cryptoService.encryptBuffer(
          Buffer.from(params.webhookSecret.trim(), 'utf8'),
        );
        webhookEnc = enc.ciphertext;
        webhookIv = enc.ivHex;
        webhookTag = enc.authTagHex;
      }
    }

    if (existing) {
      await this.db.query(
        `UPDATE payment_gateway_configs
         SET is_enabled = $2,
             simulator_enabled = $3,
             key_id = $4,
             key_secret_enc = $5,
             key_secret_iv = $6,
             key_secret_tag = $7,
             webhook_secret_enc = $8,
             webhook_secret_iv = $9,
             webhook_secret_tag = $10,
             updated_by_user_id = $11,
             updated_at = NOW()
         WHERE id = $1`,
        [
          existing.id,
          nextEnabled,
          nextSimulator,
          nextKeyId,
          keySecretEnc,
          keySecretIv,
          keySecretTag,
          webhookEnc,
          webhookIv,
          webhookTag,
          params.actorId,
        ],
      );
    } else {
      await this.db.query(
        `INSERT INTO payment_gateway_configs (
          scope, shop_id, provider, is_enabled, simulator_enabled,
          key_id, key_secret_enc, key_secret_iv, key_secret_tag,
          webhook_secret_enc, webhook_secret_iv, webhook_secret_tag,
          updated_by_user_id
        ) VALUES ($1, $2, 'razorpay', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          params.scope,
          params.scope === 'shop' ? params.shopId! : null,
          nextEnabled,
          nextSimulator,
          nextKeyId,
          keySecretEnc,
          keySecretIv,
          keySecretTag,
          webhookEnc,
          webhookIv,
          webhookTag,
          params.actorId,
        ],
      );
    }

    return this.getOwnGatewayView(params.scope, params.shopId);
  }

  async testConnection(params: {
    scope: 'platform' | 'shop';
    shopId?: string;
    keyId?: string;
    keySecret?: string;
  }): Promise<{ ok: boolean; mode: RazorpayGatewayMode; message: string }> {
    let keyId = params.keyId?.trim();
    let keySecret = params.keySecret?.trim();

    if (!keyId || !keySecret) {
      const row = await this.loadRow(params.scope, params.shopId);
      keyId = keyId || row?.key_id || undefined;
      keySecret =
        keySecret ||
        (row
          ? this.decryptOptional(
              row.key_secret_enc,
              row.key_secret_iv,
              row.key_secret_tag,
            )
          : undefined);
    }

    if (!keyId || !keySecret) {
      throw new BadRequestException(
        'Enter both Razorpay Key ID and Key Secret to test live connection.',
      );
    }

    const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const res = await fetch('https://api.razorpay.com/v1/orders?count=1', {
      method: 'GET',
      headers: { Authorization: `Basic ${auth}` },
    });

    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as {
        error?: { description?: string };
      };
      throw new BadRequestException(
        errBody.error?.description ||
          `Razorpay rejected credentials (HTTP ${res.status}).`,
      );
    }

    const mode: RazorpayGatewayMode = keyId.startsWith('rzp_test_')
      ? 'test_key'
      : 'live';
    return {
      ok: true,
      mode,
      message: `Connected cleanly to Razorpay (${mode === 'test_key' ? 'Test Keys' : 'Live Keys'}).`,
    };
  }

  private getAuthHeader(keyId: string, keySecret: string): string {
    return `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
  }

  async createOrder(params: {
    amountInr: number;
    receipt: string;
    notes?: Record<string, string>;
    shopId?: string;
  }): Promise<{
    gatewayOrderId: string;
    amountPaise: number;
    currency: 'INR';
    keyId: string | null;
    isSimulated: boolean;
    mode: RazorpayGatewayMode;
    source: RazorpayGatewayStatus['source'];
  }> {
    const resolved = await this.resolveCredentials(params.shopId);
    const { status, keySecret } = resolved;
    const amountPaise = Math.max(100, Math.round(params.amountInr * 100));

    if (!status.configured || !status.keyId || !keySecret) {
      if (!status.available) {
        throw new ServiceUnavailableException(
          'Online Razorpay payment is not configured or enabled yet.',
        );
      }
      return {
        gatewayOrderId: `order_sim_${crypto.randomBytes(8).toString('hex')}`,
        amountPaise,
        currency: 'INR',
        keyId: 'rzp_test_simulator',
        isSimulated: true,
        mode: 'simulator',
        source: status.source,
      };
    }

    const res = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: this.getAuthHeader(status.keyId, keySecret),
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
      keyId: status.keyId,
      isSimulated: false,
      mode: status.mode,
      source: status.source,
    };
  }

  signSimulatedCheckout(gatewayOrderId: string, gatewayPaymentId: string): string {
    return crypto
      .createHmac('sha256', this.simulatorSecret)
      .update(`${gatewayOrderId}|${gatewayPaymentId}`)
      .digest('hex');
  }

  async verifyCheckoutSignature(params: {
    gatewayOrderId: string;
    gatewayPaymentId: string;
    signature: string;
    shopId?: string;
  }): Promise<boolean> {
    if (
      !params.gatewayOrderId ||
      !params.gatewayPaymentId ||
      !params.signature
    ) {
      return false;
    }

    const resolved = await this.resolveCredentials(params.shopId);
    const isSimOrder = params.gatewayOrderId.startsWith('order_sim_');
    let secret: string | undefined;

    if (isSimOrder) {
      if (!resolved.status.available && !this.env.razorpaySimulatedCheckout) {
        return false;
      }
      secret = this.simulatorSecret;
    } else {
      secret = resolved.keySecret;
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

  async verifyWebhookSignature(
    rawBody: Buffer | string,
    signature: string,
    shopId?: string,
  ): Promise<boolean> {
    const resolved = await this.resolveCredentials(shopId);
    const secret =
      resolved.webhookSecret ||
      (resolved.status.simulatorEnabled ? this.simulatorSecret : undefined);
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
    shopId?: string;
  }): Promise<{
    refundId: string;
    status: string;
    isSimulated: boolean;
  }> {
    if (params.gatewayPaymentId.startsWith('pay_sim_')) {
      return {
        refundId: `rfnd_sim_${crypto.randomBytes(6).toString('hex')}`,
        status: 'processed',
        isSimulated: true,
      };
    }

    const resolved = await this.resolveCredentials(params.shopId);
    if (!resolved.status.keyId || !resolved.keySecret) {
      throw new ServiceUnavailableException(
        'Razorpay API keys are required to execute an automatic refund.',
      );
    }

    const res = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(params.gatewayPaymentId)}/refund`,
      {
        method: 'POST',
        headers: {
          Authorization: this.getAuthHeader(
            resolved.status.keyId,
            resolved.keySecret,
          ),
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
