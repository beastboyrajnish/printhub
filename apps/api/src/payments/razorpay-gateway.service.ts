import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { GatewayEnvironment, GatewayProvider } from '@printhub/shared';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const PaytmChecksum = require('paytmchecksum') as typeof import('paytmchecksum');
import { getEnvConfig } from '../common/config/env';
import { DatabaseService } from '../database/database.service';
import { CryptoService } from '../security/crypto.service';

export type RazorpayGatewayMode =
  | 'live'
  | 'test_key'
  | 'simulator'
  | 'unconfigured';

export interface RazorpayGatewayStatus {
  provider: GatewayProvider;
  environment: GatewayEnvironment;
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
  provider: GatewayProvider | null;
  environment: GatewayEnvironment | null;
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

const CASHFREE_API_VERSION = '2023-08-01';

@Injectable()
export class RazorpayGatewayService {
  private readonly logger = new Logger(RazorpayGatewayService.name);
  private readonly env = getEnvConfig();
  private readonly simulatorSecret: string;
  private readonly phonepeTokenCache = new Map<
    string,
    { token: string; expiresAtMs: number }
  >();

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

  private normalizeProvider(val?: string | null): GatewayProvider {
    if (val === 'razorpay') return 'razorpay';
    if (val === 'phonepe') return 'phonepe';
    if (val === 'paytm') return 'paytm';
    return 'cashfree';
  }

  private normalizeEnv(val?: string | null): GatewayEnvironment {
    return val === 'production' ? 'production' : 'sandbox';
  }

  private getCashfreeBaseUrl(environment: GatewayEnvironment): string {
    return environment === 'production'
      ? 'https://api.cashfree.com/pg'
      : 'https://sandbox.cashfree.com/pg';
  }

  private getPhonePeAuthUrl(environment: GatewayEnvironment): string {
    return environment === 'production'
      ? 'https://api.phonepe.com/apis/identity-manager/v1/oauth/token'
      : 'https://api-preprod.phonepe.com/apis/pg-sandbox/v1/oauth/token';
  }

  private getPhonePeBaseUrl(environment: GatewayEnvironment): string {
    return environment === 'production'
      ? 'https://api.phonepe.com/apis/pg'
      : 'https://api-preprod.phonepe.com/apis/pg-sandbox';
  }

  private getPaytmBaseUrl(environment: GatewayEnvironment): string {
    return environment === 'production'
      ? 'https://securegw.paytm.in'
      : 'https://securegw-stage.paytm.in';
  }

  private getPaytmWebsite(environment: GatewayEnvironment): string {
    if (this.env.paytmWebsite) return this.env.paytmWebsite;
    return environment === 'production' ? 'DEFAULT' : 'WEBSTAGING';
  }

  private async getPhonePeAccessToken(
    environment: GatewayEnvironment,
    clientId: string,
    clientSecret: string,
  ): Promise<string> {
    const cacheKey = `${environment}:${clientId}`;
    const cached = this.phonepeTokenCache.get(cacheKey);
    if (cached && cached.expiresAtMs > Date.now() + 60_000) {
      return cached.token;
    }

    const form = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      client_version: this.env.phonepeClientVersion || '1',
      grant_type: 'client_credentials',
    });

    const res = await fetch(this.getPhonePeAuthUrl(environment), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });

    const body = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      expires_at?: number;
      expires_in?: number;
      message?: string;
      error?: string;
    };

    if (!res.ok || !body.access_token) {
      throw new BadRequestException(
        body.message ||
          body.error ||
          `PhonePe rejected Client ID / Client Secret (HTTP ${res.status}).`,
      );
    }

    const expiresAtMs = body.expires_at
      ? body.expires_at * 1000
      : Date.now() + Number(body.expires_in || 900) * 1000;
    this.phonepeTokenCache.set(cacheKey, {
      token: body.access_token,
      expiresAtMs,
    });
    return body.access_token;
  }

  private getModeForCreds(
    provider: GatewayProvider,
    environment: GatewayEnvironment,
    keyId: string,
  ): RazorpayGatewayMode {
    if (
      provider === 'cashfree' ||
      provider === 'phonepe' ||
      provider === 'paytm'
    ) {
      return environment === 'production' ? 'live' : 'test_key';
    }
    return keyId.startsWith('rzp_test_') ? 'test_key' : 'live';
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

    const shopProvider = this.normalizeProvider(shopRow?.provider);
    const shopEnv = this.normalizeEnv(shopRow?.environment);
    const platformProvider = this.normalizeProvider(platformRow?.provider);
    const platformEnv = this.normalizeEnv(platformRow?.environment);

    // 1. Explicit shop opt-out disables online gateway for that shop
    if (shopRow && !shopRow.is_enabled) {
      return {
        status: {
          provider: shopProvider,
          environment: shopEnv,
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

    // 2. Shop-level credentials (direct settlement into shopkeeper's Cashfree/Razorpay account)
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

    if (shopRow?.key_id && shopSecret && shopRow.is_enabled) {
      return {
        status: {
          provider: shopProvider,
          environment: shopEnv,
          configured: true,
          available: true,
          isEnabled: true,
          mode: this.getModeForCreds(shopProvider, shopEnv, shopRow.key_id),
          source: 'shop',
          keyId: shopRow.key_id,
          webhookConfigured: Boolean(
            shopWebhook || shopProvider === 'cashfree' || shopProvider === 'paytm',
          ),
          simulatorEnabled: Boolean(shopRow.simulator_enabled),
          supportsAutomaticVerification: true,
          supportsAutomaticRefund: true,
        },
        keySecret: shopSecret,
        webhookSecret: shopWebhook,
      };
    }

    // 3. Platform-level DB credentials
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
          provider: platformProvider,
          environment: platformEnv,
          configured: Boolean(platformRow.key_id && platformSecret),
          available: false,
          isEnabled: false,
          mode: 'unconfigured',
          source: 'platform',
          keyId: platformRow.key_id || null,
          webhookConfigured: Boolean(
            platformWebhook || platformProvider === 'cashfree' || platformProvider === 'paytm',
          ),
          simulatorEnabled: Boolean(platformRow.simulator_enabled),
          supportsAutomaticVerification: false,
          supportsAutomaticRefund: false,
        },
      };
    }

    if (platformRow?.key_id && platformSecret && platformRow.is_enabled) {
      return {
        status: {
          provider: platformProvider,
          environment: platformEnv,
          configured: true,
          available: true,
          isEnabled: true,
          mode: this.getModeForCreds(platformProvider, platformEnv, platformRow.key_id),
          source: 'platform',
          keyId: platformRow.key_id,
          webhookConfigured: Boolean(
            platformWebhook || platformProvider === 'cashfree' || platformProvider === 'paytm',
          ),
          simulatorEnabled: Boolean(platformRow.simulator_enabled),
          supportsAutomaticVerification: true,
          supportsAutomaticRefund: true,
        },
        keySecret: platformSecret,
        webhookSecret: platformWebhook,
      };
    }

    // 4. Environment variable fallback
    if (this.env.cashfreeAppId && this.env.cashfreeSecretKey) {
      return {
        status: {
          provider: 'cashfree',
          environment: this.env.cashfreeEnvironment,
          configured: true,
          available: true,
          isEnabled: true,
          mode: this.env.cashfreeEnvironment === 'production' ? 'live' : 'test_key',
          source: 'env',
          keyId: this.env.cashfreeAppId,
          webhookConfigured: true,
          simulatorEnabled: false,
          supportsAutomaticVerification: true,
          supportsAutomaticRefund: true,
        },
        keySecret: this.env.cashfreeSecretKey,
        webhookSecret: this.env.cashfreeWebhookSecret || this.env.cashfreeSecretKey,
      };
    }

    if (this.env.phonepeClientId && this.env.phonepeClientSecret) {
      return {
        status: {
          provider: 'phonepe',
          environment: this.env.phonepeEnvironment,
          configured: true,
          available: true,
          isEnabled: true,
          mode: this.env.phonepeEnvironment === 'production' ? 'live' : 'test_key',
          source: 'env',
          keyId: this.env.phonepeClientId,
          webhookConfigured: Boolean(this.env.phonepeWebhookSecret),
          simulatorEnabled: false,
          supportsAutomaticVerification: true,
          supportsAutomaticRefund: true,
        },
        keySecret: this.env.phonepeClientSecret,
        webhookSecret: this.env.phonepeWebhookSecret,
      };
    }

    if (this.env.paytmMid && this.env.paytmMerchantKey) {
      return {
        status: {
          provider: 'paytm',
          environment: this.env.paytmEnvironment,
          configured: true,
          available: true,
          isEnabled: true,
          mode: this.env.paytmEnvironment === 'production' ? 'live' : 'test_key',
          source: 'env',
          keyId: this.env.paytmMid,
          webhookConfigured: true,
          simulatorEnabled: false,
          supportsAutomaticVerification: true,
          supportsAutomaticRefund: true,
        },
        keySecret: this.env.paytmMerchantKey,
        webhookSecret: this.env.paytmMerchantKey,
      };
    }

    if (this.env.razorpayKeyId && this.env.razorpayKeySecret) {
      return {
        status: {
          provider: 'razorpay',
          environment: this.env.razorpayKeyId.startsWith('rzp_test_')
            ? 'sandbox'
            : 'production',
          configured: true,
          available: true,
          isEnabled: true,
          mode: this.getModeForCreds('razorpay', 'sandbox', this.env.razorpayKeyId),
          source: 'env',
          keyId: this.env.razorpayKeyId,
          webhookConfigured: Boolean(this.env.razorpayWebhookSecret),
          simulatorEnabled: false,
          supportsAutomaticVerification: true,
          supportsAutomaticRefund: true,
        },
        keySecret: this.env.razorpayKeySecret,
        webhookSecret: this.env.razorpayWebhookSecret,
      };
    }

    // 5. Built-in Test Simulator toggle (Platform config governs fallback when shop has no own keys)
    const activeProvider = platformRow?.provider
      ? platformProvider
      : shopRow?.provider
        ? shopProvider
        : 'cashfree';
    const activeEnv = platformRow?.environment
      ? platformEnv
      : shopRow?.environment
        ? shopEnv
        : this.env.cashfreeEnvironment;
    const simActive = Boolean(
      platformRow?.simulator_enabled ||
        (shopRow?.simulator_enabled && shopRow?.is_enabled) ||
        this.env.razorpaySimulatedCheckout,
    );

    return {
      status: {
        provider: activeProvider,
        environment: activeEnv,
        configured: false,
        available: simActive,
        isEnabled: shopRow ? shopRow.is_enabled : true,
        mode: simActive ? 'simulator' : 'unconfigured',
        source: platformRow ? 'platform' : 'none',
        keyId: null,
        webhookConfigured: Boolean(platformWebhook || this.env.razorpayWebhookSecret),
        simulatorEnabled: simActive,
        supportsAutomaticVerification: simActive,
        supportsAutomaticRefund: simActive,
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
    const provider = row?.provider
      ? this.normalizeProvider(row.provider)
      : effective.provider;
    const environment = row?.environment
      ? this.normalizeEnv(row.environment)
      : effective.environment;

    return {
      scope,
      provider,
      environment,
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
    provider?: GatewayProvider;
    environment?: GatewayEnvironment;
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
    const nextProvider: GatewayProvider = params.provider
      ? this.normalizeProvider(params.provider)
      : this.normalizeProvider(existing?.provider);
    const nextEnv: GatewayEnvironment = params.environment
      ? this.normalizeEnv(params.environment)
      : this.normalizeEnv(existing?.environment);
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
        if (nextProvider === 'razorpay' && !cleanId.startsWith('rzp_')) {
          throw new BadRequestException(
            'Razorpay Key ID must start with "rzp_test_" or "rzp_live_".',
          );
        }
        if (nextProvider === 'cashfree' && cleanId.length < 6) {
          throw new BadRequestException(
            'Cashfree App ID looks too short. Copy the App ID from Cashfree Dashboard -> Developers -> API Keys.',
          );
        }
        if (nextProvider === 'phonepe' && cleanId.length < 4) {
          throw new BadRequestException(
            'PhonePe Client ID looks too short. Copy Client ID from PhonePe Business Developer Settings.',
          );
        }
        if (nextProvider === 'paytm' && cleanId.length < 6) {
          throw new BadRequestException(
            'Paytm Merchant ID (MID) looks too short. Copy MID from Paytm Business Dashboard -> Developer Settings.',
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
         SET provider = $2,
             environment = $3,
             is_enabled = $4,
             simulator_enabled = $5,
             key_id = $6,
             key_secret_enc = $7,
             key_secret_iv = $8,
             key_secret_tag = $9,
             webhook_secret_enc = $10,
             webhook_secret_iv = $11,
             webhook_secret_tag = $12,
             updated_by_user_id = $13,
             updated_at = NOW()
         WHERE id = $1`,
        [
          existing.id,
          nextProvider,
          nextEnv,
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
          scope, shop_id, provider, environment, is_enabled, simulator_enabled,
          key_id, key_secret_enc, key_secret_iv, key_secret_tag,
          webhook_secret_enc, webhook_secret_iv, webhook_secret_tag,
          updated_by_user_id
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [
          params.scope,
          params.scope === 'shop' ? params.shopId! : null,
          nextProvider,
          nextEnv,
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
    provider?: GatewayProvider;
    environment?: GatewayEnvironment;
    keyId?: string;
    keySecret?: string;
  }): Promise<{ ok: boolean; provider: GatewayProvider; mode: RazorpayGatewayMode; message: string }> {
    const row = await this.loadRow(params.scope, params.shopId);
    const provider = params.provider
      ? this.normalizeProvider(params.provider)
      : this.normalizeProvider(row?.provider);
    const environment = params.environment
      ? this.normalizeEnv(params.environment)
      : this.normalizeEnv(row?.environment);
    const keyId = params.keyId?.trim() || row?.key_id || undefined;
    const keySecret =
      params.keySecret?.trim() ||
      (row
        ? this.decryptOptional(
            row.key_secret_enc,
            row.key_secret_iv,
            row.key_secret_tag,
          )
        : undefined);

    if (!keyId || !keySecret) {
      throw new BadRequestException(
        provider === 'cashfree'
          ? 'Enter both Cashfree App ID and Secret Key to test live connection.'
          : provider === 'phonepe'
            ? 'Enter both PhonePe Client ID and Client Secret to test live connection.'
            : provider === 'paytm'
              ? 'Enter both Paytm Merchant ID (MID) and Merchant Key to test live connection.'
              : 'Enter both Razorpay Key ID and Key Secret to test live connection.',
      );
    }

    if (provider === 'paytm') {
      const bodyPayload = {
        mid: keyId,
        orderId: `PRINTHUB_PROBE_${Date.now()}`,
      };
      const signature = await PaytmChecksum.generateSignature(
        JSON.stringify(bodyPayload),
        keySecret,
      );
      const res = await fetch(
        `${this.getPaytmBaseUrl(environment)}/v3/order/status`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            body: bodyPayload,
            head: { signature },
          }),
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        body?: {
          resultInfo?: {
            resultStatus?: string;
            resultCode?: string;
            resultMsg?: string;
          };
        };
      };
      const info = data.body?.resultInfo;
      const resultMsg = info?.resultMsg || '';
      const resultCode = String(info?.resultCode || '');
      if (
        res.status === 401 ||
        res.status === 403 ||
        ['2005', '308', '325', '401', '501'].includes(resultCode) ||
        /invalid\s*(mid|checksum|signature|merchant)|unauthorized/i.test(resultMsg)
      ) {
        throw new BadRequestException(
          resultMsg || `Paytm rejected MID / Merchant Key (HTTP ${res.status}).`,
        );
      }
      if (!res.ok) {
        throw new BadRequestException(
          resultMsg || `Paytm API check failed (HTTP ${res.status}).`,
        );
      }
      const mode: RazorpayGatewayMode =
        environment === 'production' ? 'live' : 'test_key';
      return {
        ok: true,
        provider: 'paytm',
        mode,
        message: `Connected cleanly to Paytm PG (${environment === 'production' ? 'Production Live' : 'Staging Sandbox'}).`,
      };
    }

    if (provider === 'phonepe') {
      await this.getPhonePeAccessToken(environment, keyId, keySecret);
      const mode: RazorpayGatewayMode =
        environment === 'production' ? 'live' : 'test_key';
      return {
        ok: true,
        provider: 'phonepe',
        mode,
        message: `Connected cleanly to PhonePe PG (${environment === 'production' ? 'Production Live' : 'Sandbox Test'}).`,
      };
    }

    if (provider === 'cashfree') {
      const probeUrl = `${this.getCashfreeBaseUrl(environment)}/orders/printhub_auth_probe_${Date.now()}`;
      const res = await fetch(probeUrl, {
        method: 'GET',
        headers: {
          'x-api-version': CASHFREE_API_VERSION,
          'x-client-id': keyId,
          'x-client-secret': keySecret,
        },
      });
      if (res.status === 401 || res.status === 403) {
        const errBody = (await res.json().catch(() => ({}))) as { message?: string };
        throw new BadRequestException(
          errBody.message || `Cashfree rejected App ID / Secret Key (HTTP ${res.status}).`,
        );
      }
      if (!res.ok && res.status !== 404) {
        const errBody = (await res.json().catch(() => ({}))) as { message?: string };
        throw new BadRequestException(
          errBody.message || `Cashfree API check failed (HTTP ${res.status}).`,
        );
      }
      const mode: RazorpayGatewayMode =
        environment === 'production' ? 'live' : 'test_key';
      return {
        ok: true,
        provider: 'cashfree',
        mode,
        message: `Connected cleanly to Cashfree (${environment === 'production' ? 'Production Live' : 'Sandbox Test'}).`,
      };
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
      provider: 'razorpay',
      mode,
      message: `Connected cleanly to Razorpay (${mode === 'test_key' ? 'Test Keys' : 'Live Keys'}).`,
    };
  }

  private getRazorpayAuthHeader(keyId: string, keySecret: string): string {
    return `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
  }

  async createOrder(params: {
    amountInr: number;
    receipt: string;
    notes?: Record<string, string>;
    shopId?: string;
    customerName?: string;
    customerEmail?: string;
    customerPhone?: string;
    returnUrl?: string;
  }): Promise<{
    provider: GatewayProvider;
    environment: GatewayEnvironment;
    gatewayOrderId: string;
    paymentSessionId?: string;
    redirectUrl?: string;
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
          'Online payment gateway is not configured or enabled yet.',
        );
      }
      const hex = crypto.randomBytes(8).toString('hex');
      if (status.provider === 'cashfree') {
        return {
          provider: 'cashfree',
          environment: status.environment,
          gatewayOrderId: `cf_ord_sim_${hex}`,
          paymentSessionId: `session_sim_${hex}`,
          amountPaise,
          currency: 'INR',
          keyId: 'cf_test_simulator',
          isSimulated: true,
          mode: 'simulator',
          source: status.source,
        };
      }
      if (status.provider === 'phonepe') {
        return {
          provider: 'phonepe',
          environment: status.environment,
          gatewayOrderId: `pp_ord_sim_${hex}`,
          amountPaise,
          currency: 'INR',
          keyId: 'pp_test_simulator',
          isSimulated: true,
          mode: 'simulator',
          source: status.source,
        };
      }
      if (status.provider === 'paytm') {
        return {
          provider: 'paytm',
          environment: status.environment,
          gatewayOrderId: `ptm_ord_sim_${hex}`,
          paymentSessionId: `ptm_txn_sim_${hex}`,
          amountPaise,
          currency: 'INR',
          keyId: 'ptm_test_simulator',
          isSimulated: true,
          mode: 'simulator',
          source: status.source,
        };
      }
      return {
        provider: 'razorpay',
        environment: status.environment,
        gatewayOrderId: `order_sim_${hex}`,
        amountPaise,
        currency: 'INR',
        keyId: 'rzp_test_simulator',
        isSimulated: true,
        mode: 'simulator',
        source: status.source,
      };
    }

    if (status.provider === 'paytm') {
      const safeReceipt = params.receipt.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24);
      const ptmOrderId = `ptm_${safeReceipt}_${Date.now().toString(36)}`.slice(0, 48);
      const digitsPhone = (params.customerPhone || '').replace(/\D/g, '').slice(-10);
      const customerId = `cust_${crypto
        .createHash('md5')
        .update(params.receipt)
        .digest('hex')
        .slice(0, 14)}`;
      const amountValue = Number(Math.max(1, params.amountInr).toFixed(2)).toFixed(2);
      const baseUrl = this.getPaytmBaseUrl(status.environment);
      const callbackUrl = `${baseUrl}/theia/paytmCallback?ORDER_ID=${encodeURIComponent(ptmOrderId)}`;

      const bodyPayload: Record<string, unknown> = {
        requestType: 'Payment',
        mid: status.keyId,
        websiteName: this.getPaytmWebsite(status.environment),
        orderId: ptmOrderId,
        callbackUrl,
        txnAmount: {
          value: amountValue,
          currency: 'INR',
        },
        userInfo: {
          custId: customerId,
          ...(digitsPhone.length === 10 ? { mobile: digitsPhone } : {}),
          ...(params.customerEmail ? { email: params.customerEmail } : {}),
        },
        extendInfo: {
          udf1: params.notes?.kind || 'customer_order',
          udf2: params.notes?.shopId || params.shopId || '',
          udf3: params.notes?.orderId || params.receipt,
        },
      };

      const signature = await PaytmChecksum.generateSignature(
        JSON.stringify(bodyPayload),
        keySecret,
      );

      const res = await fetch(
        `${baseUrl}/theia/api/v1/initiateTransaction?mid=${encodeURIComponent(status.keyId)}&orderId=${encodeURIComponent(ptmOrderId)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            body: bodyPayload,
            head: { signature },
          }),
        },
      );

      const data = (await res.json().catch(() => ({}))) as {
        body?: {
          txnToken?: string;
          resultInfo?: { resultStatus?: string; resultMsg?: string };
        };
      };

      if (!res.ok || !data.body?.txnToken) {
        this.logger.error(
          `Paytm createOrder failed (${res.status}): ${JSON.stringify(data)}`,
        );
        throw new ServiceUnavailableException(
          data.body?.resultInfo?.resultMsg ||
            'Failed to initiate Paytm PG checkout order.',
        );
      }

      return {
        provider: 'paytm',
        environment: status.environment,
        gatewayOrderId: ptmOrderId,
        paymentSessionId: data.body.txnToken,
        amountPaise,
        currency: 'INR',
        keyId: status.keyId,
        isSimulated: false,
        mode: status.mode,
        source: status.source,
      };
    }

    if (status.provider === 'phonepe') {
      const accessToken = await this.getPhonePeAccessToken(
        status.environment,
        status.keyId,
        keySecret,
      );
      const safeReceipt = params.receipt.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24);
      const merchantOrderId = `pp_${safeReceipt}_${Date.now().toString(36)}`.slice(0, 48);

      let redirectUrl = params.returnUrl || `${this.env.appPublicUrl.replace(/\/+$/, '')}`;
      try {
        const parsed = new URL(redirectUrl);
        parsed.searchParams.set('pp_order_id', merchantOrderId);
        redirectUrl = parsed.toString();
      } catch {
        // leave redirectUrl as-is if non-standard
      }

      const res = await fetch(
        `${this.getPhonePeBaseUrl(status.environment)}/checkout/v2/pay`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `O-Bearer ${accessToken}`,
          },
          body: JSON.stringify({
            merchantOrderId,
            amount: amountPaise,
            expireAfter: 1200,
            paymentFlow: {
              type: 'PG_CHECKOUT',
              message: `PrinttHub Order ${params.receipt}`.slice(0, 100),
              merchantUrls: { redirectUrl },
            },
            metaInfo: {
              udf1: params.notes?.kind || 'customer_order',
              udf2: params.notes?.shopId || params.shopId || '',
              udf3: params.notes?.orderId || params.receipt,
            },
          }),
        },
      );

      const body = (await res.json().catch(() => ({}))) as {
        orderId?: string;
        redirectUrl?: string;
        state?: string;
        message?: string;
      };
      if (!res.ok || !body.redirectUrl) {
        this.logger.error(
          `PhonePe createOrder failed (${res.status}): ${JSON.stringify(body)}`,
        );
        throw new ServiceUnavailableException(
          body.message || 'Failed to initiate PhonePe checkout order.',
        );
      }

      return {
        provider: 'phonepe',
        environment: status.environment,
        gatewayOrderId: merchantOrderId,
        redirectUrl: body.redirectUrl,
        amountPaise,
        currency: 'INR',
        keyId: status.keyId,
        isSimulated: false,
        mode: status.mode,
        source: status.source,
      };
    }

    if (status.provider === 'cashfree') {
      const safeReceipt = params.receipt.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24);
      const cfOrderId = `cf_${safeReceipt}_${Date.now().toString(36)}`.slice(0, 48);
      const digitsPhone = (params.customerPhone || '').replace(/\D/g, '').slice(-10);
      const customerPhone = digitsPhone.length === 10 ? digitsPhone : '9999999999';
      const customerId = `cust_${crypto
        .createHash('md5')
        .update(params.receipt)
        .digest('hex')
        .slice(0, 14)}`;

      let cashfreeReturnUrl = params.returnUrl;
      if (cashfreeReturnUrl) {
        try {
          const parsed = new URL(cashfreeReturnUrl);
          parsed.searchParams.set('cf_order_id', cfOrderId);
          cashfreeReturnUrl = parsed.toString();
        } catch {
          // preserve raw returnUrl if non-URL
        }
      }

      const res = await fetch(`${this.getCashfreeBaseUrl(status.environment)}/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-version': CASHFREE_API_VERSION,
          'x-client-id': status.keyId,
          'x-client-secret': keySecret,
        },
        body: JSON.stringify({
          order_id: cfOrderId,
          order_amount: Number(Math.max(1, params.amountInr).toFixed(2)),
          order_currency: 'INR',
          customer_details: {
            customer_id: customerId,
            customer_phone: customerPhone,
            ...(params.customerEmail ? { customer_email: params.customerEmail } : {}),
            ...(params.customerName
              ? { customer_name: params.customerName.slice(0, 80) }
              : {}),
          },
          ...(cashfreeReturnUrl
            ? { order_meta: { return_url: cashfreeReturnUrl } }
            : {}),
          ...(params.notes ? { order_tags: params.notes } : {}),
        }),
      });

      const body = (await res.json().catch(() => ({}))) as {
        order_id?: string;
        payment_session_id?: string;
        order_amount?: number;
        message?: string;
      };
      if (!res.ok || !body.order_id || !body.payment_session_id) {
        this.logger.error(
          `Cashfree createOrder failed (${res.status}): ${JSON.stringify(body)}`,
        );
        throw new ServiceUnavailableException(
          body.message || 'Failed to initiate Cashfree checkout order.',
        );
      }

      return {
        provider: 'cashfree',
        environment: status.environment,
        gatewayOrderId: body.order_id,
        paymentSessionId: body.payment_session_id,
        amountPaise: body.order_amount ? Math.round(body.order_amount * 100) : amountPaise,
        currency: 'INR',
        keyId: status.keyId,
        isSimulated: false,
        mode: status.mode,
        source: status.source,
      };
    }

    const res = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: this.getRazorpayAuthHeader(status.keyId, keySecret),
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
      provider: 'razorpay',
      environment: status.environment,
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

  async verifyOrderPayment(params: {
    gatewayOrderId: string;
    gatewayPaymentId?: string;
    signature?: string;
    expectedAmountInr?: number;
    shopId?: string;
  }): Promise<{
    ok: boolean;
    provider: GatewayProvider;
    gatewayPaymentId: string;
    isSimulated: boolean;
  }> {
    if (!params.gatewayOrderId) {
      return { ok: false, provider: 'razorpay', gatewayPaymentId: '', isSimulated: false };
    }

    const isSimOrder =
      params.gatewayOrderId.startsWith('order_sim_') ||
      params.gatewayOrderId.startsWith('cf_ord_sim_') ||
      params.gatewayOrderId.startsWith('pp_ord_sim_') ||
      params.gatewayOrderId.startsWith('ptm_ord_sim_');
    const resolved = await this.resolveCredentials(params.shopId);

    if (isSimOrder) {
      const provider: GatewayProvider = params.gatewayOrderId.startsWith('cf_ord_sim_')
        ? 'cashfree'
        : params.gatewayOrderId.startsWith('pp_ord_sim_')
          ? 'phonepe'
          : params.gatewayOrderId.startsWith('ptm_ord_sim_')
            ? 'paytm'
            : 'razorpay';
      if (!resolved.status.available && !this.env.razorpaySimulatedCheckout) {
        return { ok: false, provider, gatewayPaymentId: '', isSimulated: true };
      }
      if (!params.gatewayPaymentId || !params.signature) {
        return { ok: false, provider, gatewayPaymentId: '', isSimulated: true };
      }
      const expected = this.signSimulatedCheckout(
        params.gatewayOrderId,
        params.gatewayPaymentId,
      );
      const a = Buffer.from(expected, 'utf8');
      const b = Buffer.from(params.signature.trim(), 'utf8');
      const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
      return {
        ok,
        provider,
        gatewayPaymentId: params.gatewayPaymentId,
        isSimulated: true,
      };
    }

    const usePaytm =
      resolved.status.provider === 'paytm' ||
      params.gatewayOrderId.startsWith('ptm_');

    if (usePaytm) {
      if (!resolved.status.keyId || !resolved.keySecret) {
        return { ok: false, provider: 'paytm', gatewayPaymentId: '', isSimulated: false };
      }
      const bodyPayload = {
        mid: resolved.status.keyId,
        orderId: params.gatewayOrderId,
      };
      const signature = await PaytmChecksum.generateSignature(
        JSON.stringify(bodyPayload),
        resolved.keySecret,
      );
      const res = await fetch(
        `${this.getPaytmBaseUrl(resolved.status.environment)}/v3/order/status`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            body: bodyPayload,
            head: { signature },
          }),
        },
      );
      if (!res.ok) {
        return { ok: false, provider: 'paytm', gatewayPaymentId: '', isSimulated: false };
      }
      const data = (await res.json().catch(() => ({}))) as {
        body?: {
          txnId?: string;
          txnAmount?: string;
          resultInfo?: { resultStatus?: string };
        };
      };
      const txnAmount = Number(data.body?.txnAmount || 0);
      const amountOk =
        params.expectedAmountInr === undefined ||
        txnAmount + 0.01 >= params.expectedAmountInr;
      if (
        data.body?.resultInfo?.resultStatus !== 'TXN_SUCCESS' ||
        !data.body?.txnId ||
        !amountOk
      ) {
        return { ok: false, provider: 'paytm', gatewayPaymentId: '', isSimulated: false };
      }
      return {
        ok: true,
        provider: 'paytm',
        gatewayPaymentId: String(data.body.txnId),
        isSimulated: false,
      };
    }

    const usePhonePe =
      resolved.status.provider === 'phonepe' ||
      params.gatewayOrderId.startsWith('pp_');

    if (usePhonePe) {
      if (!resolved.status.keyId || !resolved.keySecret) {
        return { ok: false, provider: 'phonepe', gatewayPaymentId: '', isSimulated: false };
      }
      const accessToken = await this.getPhonePeAccessToken(
        resolved.status.environment,
        resolved.status.keyId,
        resolved.keySecret,
      );
      const url = `${this.getPhonePeBaseUrl(resolved.status.environment)}/checkout/v2/order/${encodeURIComponent(params.gatewayOrderId)}/status?details=false`;
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `O-Bearer ${accessToken}`,
        },
      });
      if (!res.ok) {
        return { ok: false, provider: 'phonepe', gatewayPaymentId: '', isSimulated: false };
      }
      const data = (await res.json().catch(() => ({}))) as {
        orderId?: string;
        state?: string;
        amount?: number;
        paymentDetails?: Array<{
          transactionId?: string;
          state?: string;
          amount?: number;
        }>;
      };
      const expectedPaise =
        params.expectedAmountInr !== undefined
          ? Math.round(params.expectedAmountInr * 100)
          : undefined;
      const completedDetail = data.paymentDetails?.find(
        (d) => d.state === 'COMPLETED',
      );
      const amountOk =
        expectedPaise === undefined ||
        Number(data.amount || 0) + 1 >= expectedPaise;
      if (data.state !== 'COMPLETED' || !amountOk) {
        return { ok: false, provider: 'phonepe', gatewayPaymentId: '', isSimulated: false };
      }
      return {
        ok: true,
        provider: 'phonepe',
        gatewayPaymentId: String(
          completedDetail?.transactionId || data.orderId || params.gatewayOrderId,
        ),
        isSimulated: false,
      };
    }

    const useCashfree =
      resolved.status.provider === 'cashfree' ||
      params.gatewayOrderId.startsWith('cf_');

    if (useCashfree) {
      if (!resolved.status.keyId || !resolved.keySecret) {
        return { ok: false, provider: 'cashfree', gatewayPaymentId: '', isSimulated: false };
      }
      const url = `${this.getCashfreeBaseUrl(resolved.status.environment)}/orders/${encodeURIComponent(params.gatewayOrderId)}/payments`;
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          'x-api-version': CASHFREE_API_VERSION,
          'x-client-id': resolved.status.keyId,
          'x-client-secret': resolved.keySecret,
        },
      });
      if (!res.ok) {
        return { ok: false, provider: 'cashfree', gatewayPaymentId: '', isSimulated: false };
      }
      const payments = (await res.json().catch(() => [])) as Array<{
        cf_payment_id?: string | number;
        payment_status?: string;
        payment_currency?: string;
        payment_amount?: number;
        is_captured?: boolean;
      }>;
      const paid = Array.isArray(payments)
        ? payments.find(
            (p) =>
              p.payment_status === 'SUCCESS' &&
              (!p.payment_currency || p.payment_currency === 'INR') &&
              (params.expectedAmountInr === undefined ||
                Number(p.payment_amount || 0) + 0.01 >= params.expectedAmountInr),
          )
        : undefined;
      if (!paid?.cf_payment_id) {
        return { ok: false, provider: 'cashfree', gatewayPaymentId: '', isSimulated: false };
      }
      return {
        ok: true,
        provider: 'cashfree',
        gatewayPaymentId: String(paid.cf_payment_id),
        isSimulated: false,
      };
    }

    if (!params.gatewayPaymentId || !params.signature || !resolved.keySecret) {
      return { ok: false, provider: 'razorpay', gatewayPaymentId: '', isSimulated: false };
    }

    const expected = crypto
      .createHmac('sha256', resolved.keySecret)
      .update(`${params.gatewayOrderId}|${params.gatewayPaymentId}`)
      .digest('hex');

    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(params.signature.trim(), 'utf8');
    const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
    return {
      ok,
      provider: 'razorpay',
      gatewayPaymentId: params.gatewayPaymentId,
      isSimulated: false,
    };
  }

  async verifyCheckoutSignature(params: {
    gatewayOrderId: string;
    gatewayPaymentId: string;
    signature: string;
    shopId?: string;
  }): Promise<boolean> {
    const res = await this.verifyOrderPayment(params);
    return res.ok;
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

  async verifyCashfreeWebhookSignature(
    rawBody: Buffer | string,
    signature: string | undefined,
    timestamp: string | undefined,
    shopId?: string,
  ): Promise<boolean> {
    if (!signature || !timestamp) return false;
    const resolved = await this.resolveCredentials(shopId);
    const secret =
      resolved.webhookSecret ||
      resolved.keySecret ||
      (resolved.status.simulatorEnabled ? this.simulatorSecret : undefined);
    if (!secret) return false;

    const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
    const expected = crypto
      .createHmac('sha256', secret)
      .update(`${timestamp}${bodyStr}`)
      .digest('base64');

    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(signature.trim(), 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  async verifyPhonePeWebhookAuthorization(
    authorizationHeader: string | undefined,
    shopId?: string,
  ): Promise<boolean> {
    if (!authorizationHeader) return false;
    const resolved = await this.resolveCredentials(shopId);
    const webhookAuth =
      resolved.webhookSecret ||
      (resolved.status.simulatorEnabled ? this.simulatorSecret : undefined);
    if (!webhookAuth) return false;

    const cleanHeader = authorizationHeader.replace(/^SHA256\s+/i, '').trim();
    const expected = webhookAuth.includes(':')
      ? crypto.createHash('sha256').update(webhookAuth).digest('hex')
      : webhookAuth.trim();

    const a = Buffer.from(expected.toLowerCase(), 'utf8');
    const b = Buffer.from(cleanHeader.toLowerCase(), 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  async verifyPaytmWebhookChecksum(
    payload: Record<string, unknown>,
    shopId?: string,
  ): Promise<boolean> {
    const resolved = await this.resolveCredentials(shopId);
    const merchantKey = resolved.keySecret || resolved.webhookSecret;
    if (!merchantKey) return false;

    const head = (payload.head as Record<string, unknown>) || {};
    const bodyObj = (payload.body as Record<string, unknown>) || null;
    const checksum =
      typeof payload.CHECKSUMHASH === 'string'
        ? payload.CHECKSUMHASH
        : typeof head.signature === 'string'
          ? head.signature
          : '';
    if (!checksum) return false;

    if (bodyObj) {
      return Boolean(
        await PaytmChecksum.verifySignature(
          JSON.stringify(bodyObj),
          merchantKey,
          checksum,
        ),
      );
    }

    const flatParams: Record<string, string> = {};
    for (const [k, v] of Object.entries(payload)) {
      if (k === 'CHECKSUMHASH' || v === undefined || v === null) continue;
      flatParams[k] = typeof v === 'string' ? v : JSON.stringify(v);
    }
    return Boolean(
      await PaytmChecksum.verifySignature(flatParams, merchantKey, checksum),
    );
  }

  async createRefund(params: {
    gatewayOrderId?: string;
    gatewayPaymentId: string;
    amountInr: number;
    notes?: Record<string, string>;
    shopId?: string;
    providerHint?: GatewayProvider;
  }): Promise<{
    refundId: string;
    status: string;
    isSimulated: boolean;
  }> {
    if (
      params.gatewayPaymentId.startsWith('pay_sim_') ||
      params.gatewayPaymentId.startsWith('cf_pay_sim_') ||
      params.gatewayPaymentId.startsWith('pp_pay_sim_') ||
      params.gatewayPaymentId.startsWith('ptm_pay_sim_')
    ) {
      return {
        refundId: `rfnd_sim_${crypto.randomBytes(6).toString('hex')}`,
        status: 'processed',
        isSimulated: true,
      };
    }

    const resolved = await this.resolveCredentials(params.shopId);
    const isPaytm =
      params.providerHint === 'paytm' ||
      params.gatewayOrderId?.startsWith('ptm_') ||
      resolved.status.provider === 'paytm';

    if (isPaytm) {
      if (!resolved.status.keyId || !resolved.keySecret || !params.gatewayOrderId) {
        throw new ServiceUnavailableException(
          'Paytm MID, Merchant Key, and order ID are required for automatic refund.',
        );
      }
      const refId = `ptm_rfnd_${crypto.randomBytes(6).toString('hex')}`;
      const bodyPayload = {
        mid: resolved.status.keyId,
        txnType: 'REFUND',
        orderId: params.gatewayOrderId,
        txnId: params.gatewayPaymentId,
        refId,
        refundAmount: Number(Math.max(1, params.amountInr).toFixed(2)).toFixed(2),
      };
      const signature = await PaytmChecksum.generateSignature(
        JSON.stringify(bodyPayload),
        resolved.keySecret,
      );
      const res = await fetch(
        `${this.getPaytmBaseUrl(resolved.status.environment)}/refund/apply`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            body: bodyPayload,
            head: { signature },
          }),
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        body?: {
          refundId?: string;
          refId?: string;
          resultInfo?: { resultStatus?: string; resultMsg?: string };
        };
      };
      const rStatus = data.body?.resultInfo?.resultStatus;
      if (!res.ok || (rStatus !== 'PENDING' && rStatus !== 'TXN_SUCCESS')) {
        this.logger.error(
          `Paytm refund failed (${res.status}): ${JSON.stringify(data)}`,
        );
        throw new ServiceUnavailableException(
          data.body?.resultInfo?.resultMsg || 'Paytm automatic refund failed.',
        );
      }
      return {
        refundId: String(data.body?.refundId || data.body?.refId || refId),
        status: rStatus === 'TXN_SUCCESS' ? 'processed' : 'pending',
        isSimulated: false,
      };
    }

    const isPhonePe =
      params.providerHint === 'phonepe' ||
      params.gatewayOrderId?.startsWith('pp_') ||
      resolved.status.provider === 'phonepe';

    if (isPhonePe) {
      if (!resolved.status.keyId || !resolved.keySecret || !params.gatewayOrderId) {
        throw new ServiceUnavailableException(
          'PhonePe Client ID, Client Secret, and order ID are required for automatic refund.',
        );
      }
      const accessToken = await this.getPhonePeAccessToken(
        resolved.status.environment,
        resolved.status.keyId,
        resolved.keySecret,
      );
      const merchantRefundId = `pp_rfnd_${crypto.randomBytes(6).toString('hex')}`;
      const res = await fetch(
        `${this.getPhonePeBaseUrl(resolved.status.environment)}/payments/v2/refund`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `O-Bearer ${accessToken}`,
          },
          body: JSON.stringify({
            merchantRefundId,
            originalMerchantOrderId: params.gatewayOrderId,
            amount: Math.max(100, Math.round(params.amountInr * 100)),
          }),
        },
      );
      const body = (await res.json().catch(() => ({}))) as {
        refundId?: string;
        state?: string;
        message?: string;
      };
      if (!res.ok || (!body.refundId && !merchantRefundId)) {
        this.logger.error(
          `PhonePe refund failed (${res.status}): ${JSON.stringify(body)}`,
        );
        throw new ServiceUnavailableException(
          body.message || 'PhonePe automatic refund failed.',
        );
      }
      return {
        refundId: String(body.refundId || merchantRefundId),
        status: (body.state || 'PENDING').toLowerCase(),
        isSimulated: false,
      };
    }
    const isCashfree =
      params.providerHint === 'cashfree' ||
      params.gatewayOrderId?.startsWith('cf_') ||
      resolved.status.provider === 'cashfree';

    if (isCashfree) {
      if (!resolved.status.keyId || !resolved.keySecret || !params.gatewayOrderId) {
        throw new ServiceUnavailableException(
          'Cashfree API credentials and order ID are required for automatic refund.',
        );
      }
      const refundId = `cf_rfnd_${crypto.randomBytes(6).toString('hex')}`;
      const res = await fetch(
        `${this.getCashfreeBaseUrl(resolved.status.environment)}/orders/${encodeURIComponent(params.gatewayOrderId)}/refunds`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-version': CASHFREE_API_VERSION,
            'x-client-id': resolved.status.keyId,
            'x-client-secret': resolved.keySecret,
          },
          body: JSON.stringify({
            refund_amount: Number(Math.max(1, params.amountInr).toFixed(2)),
            refund_id: refundId,
            refund_note: (
              params.notes?.reason || 'PrinttHub automatic refund'
            ).slice(0, 100),
          }),
        },
      );
      const body = (await res.json().catch(() => ({}))) as {
        cf_refund_id?: string | number;
        refund_id?: string;
        refund_status?: string;
        message?: string;
      };
      if (!res.ok || (!body.cf_refund_id && !body.refund_id)) {
        this.logger.error(
          `Cashfree refund failed (${res.status}): ${JSON.stringify(body)}`,
        );
        throw new ServiceUnavailableException(
          body.message || 'Cashfree automatic refund failed.',
        );
      }
      return {
        refundId: String(body.cf_refund_id || body.refund_id || refundId),
        status: (body.refund_status || 'PENDING').toLowerCase(),
        isSimulated: false,
      };
    }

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
          Authorization: this.getRazorpayAuthHeader(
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
