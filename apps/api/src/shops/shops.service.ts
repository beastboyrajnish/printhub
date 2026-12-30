import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as QRCode from 'qrcode';
import sharp from 'sharp';
import { GatewayProvider, ShopPricingConfig } from '@printhub/shared';
import { DatabaseService } from '../database/database.service';
import { StorageService } from '../security/storage.service';
import { MalwareScannerService } from '../security/malware-scanner.service';
import { AuditService } from '../security/audit.service';
import { getEnvConfig } from '../common/config/env';
import { RazorpayGatewayService } from '../payments/razorpay-gateway.service';

@Injectable()
export class ShopsService {
  private readonly env = getEnvConfig();

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly scanner: MalwareScannerService,
    private readonly audit: AuditService,
    private readonly gateway: RazorpayGatewayService,
  ) {}

  async listPublicPilotShops() {
    const res = await this.db.query(
      `SELECT s.id, s.slug, s.name, s.description, s.address, s.city,
              s.brand_color, s.is_verified, s.cash_policy, s.logo_storage_key,
              p.rate_a4_bw, p.rate_a4_color
       FROM shops s
       JOIN shop_pricing p ON p.shop_id = s.id
       WHERE s.status = 'active'
       ORDER BY s.is_verified DESC, s.created_at ASC`,
    );
    return res.rows.map((row) => ({
      ...row,
      hasLogo: Boolean(row.logo_storage_key),
      qrUrl: `${this.env.appPublicUrl}/shop/${row.slug}`,
    }));
  }

  async getPublicShopBySlug(slug: string) {
    const shopRes = await this.db.query<{
      id: string;
      slug: string;
      name: string;
      description: string | null;
      address: string;
      city: string;
      contact_phone: string;
      contact_email: string | null;
      logo_storage_key: string | null;
      brand_color: string;
      upi_id: string | null;
      upi_qr_storage_key: string | null;
      status: string;
      is_verified: boolean;
      acceptance_mode: string;
      cash_policy: string;
      printing_control_state: string;
    }>(`SELECT * FROM shops WHERE slug = $1`, [slug]);

    if (shopRes.rowCount === 0) {
      throw new NotFoundException('Printing shop not found.');
    }
    const shop = shopRes.rows[0];

    const subRes = await this.db.query<{ status: string }>(
      `SELECT status FROM subscriptions WHERE shop_id = $1`,
      [shop.id],
    );
    const subStatus = subRes.rows[0]?.status ?? 'trial';

    if (shop.status === 'suspended' || subStatus === 'suspended') {
      throw new ForbiddenException(
        'This shop is temporarily unavailable on PrinttHub.',
      );
    }

    const pricingRes = await this.db.query(
      `SELECT * FROM shop_pricing WHERE shop_id = $1`,
      [shop.id],
    );

    const printersRes = await this.db.query(
      `SELECT p.id, p.name, p.connection_type, p.status, p.is_simulated, p.last_checked_at,
              pc.supports_color, pc.supports_bw, pc.supports_duplex, pc.paper_sizes
       FROM printers p
       JOIN printer_capabilities pc ON pc.printer_id = p.id
       WHERE p.shop_id = $1 AND p.is_enabled = true`,
      [shop.id],
    );

    const onlineDeviceRes = await this.db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
       FROM devices
       WHERE shop_id = $1 AND status = 'online' AND last_heartbeat_at > NOW() - INTERVAL '3 minutes'`,
      [shop.id],
    );
    const agentOnline = Number(onlineDeviceRes.rows[0]?.count ?? 0) > 0;

    const shopUrl = `${this.env.appPublicUrl}/shop/${shop.slug}`;
    const qrDataUrl = await QRCode.toDataURL(shopUrl, {
      width: 320,
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    });

    return {
      id: shop.id,
      slug: shop.slug,
      name: shop.name,
      description: shop.description,
      address: shop.address,
      city: shop.city,
      contactPhone: shop.contact_phone,
      contactEmail: shop.contact_email,
      brandColor: shop.brand_color,
      hasLogo: Boolean(shop.logo_storage_key),
      logoUrl: shop.logo_storage_key
        ? `${this.env.apiPublicUrl}/shops/public/${shop.slug}/logo`
        : null,
      upiId: shop.upi_id,
      hasUpiQr: Boolean(shop.upi_qr_storage_key || shop.upi_id),
      hasStaticUpiQr: Boolean(shop.upi_qr_storage_key),
      upiQrUrl:
        shop.upi_qr_storage_key || shop.upi_id
          ? `${this.env.apiPublicUrl}/shops/public/${shop.slug}/upi-qr`
          : null,
      isVerified: shop.is_verified,
      acceptanceMode: shop.acceptance_mode,
      cashPolicy: shop.cash_policy,
      printingControlState: shop.printing_control_state,
      agentOnline,
      shopUrl,
      qrDataUrl,
      gateway: await this.gateway.getStatus(shop.id),
      pricing: this.formatPricingRow(pricingRes.rows[0]),
      printers: printersRes.rows,
    };
  }

  formatPricingRow(row: Record<string, unknown>): ShopPricingConfig {
    const rawOther =
      (row.other_paper_rates as Record<string, { bw: number; color: number }>) || {};
    const { A4_DOUBLE: doubleA4, ...paperRates } = rawOther;
    const rateA4Bw = Number(row.rate_a4_bw);
    const rateA4Color = Number(row.rate_a4_color);
    const rawTemplates =
      (row.template_rates as ShopPricingConfig['template_rates']) || {
        normal: 0,
        aadhaar: 20,
        pan: 0,
        id_card: 25,
        passport_photo: 40,
      };
    return {
      currency: String(row.currency ?? 'INR'),
      rate_a4_bw: rateA4Bw,
      rate_a4_color: rateA4Color,
      double_sided_rates: {
        bw: Number(doubleA4?.bw ?? rateA4Bw),
        color: Number(doubleA4?.color ?? rateA4Color),
      },
      double_sided_discount_per_page: Number(row.double_sided_discount_per_page ?? 0),
      double_sided_multiplier: Number(row.double_sided_multiplier ?? 1),
      other_paper_rates: paperRates,
      template_rates: {
        ...rawTemplates,
        pan: 0,
      },
      bulk_rules: (row.bulk_rules as ShopPricingConfig['bulk_rules']) || [],
      additional_copy_discount_percent: Number(
        row.additional_copy_discount_percent ?? 0,
      ),
      minimum_order_amount: Number(row.minimum_order_amount ?? 0),
    };
  }

  async getPublicAsset(slug: string, kind: 'logo' | 'upi_qr'): Promise<Buffer> {
    const col = kind === 'logo' ? 'logo_storage_key' : 'upi_qr_storage_key';
    const res = await this.db.query<Record<string, string | null>>(
      `SELECT ${col} FROM shops WHERE slug = $1`,
      [slug],
    );
    if (res.rowCount === 0 || !res.rows[0][col]) {
      throw new NotFoundException('Shop asset not found.');
    }
    return this.storage.getPublicAssetObject(res.rows[0][col]!);
  }

  async getShopUpiQrAsset(
    slug: string,
    opts?: { amount?: string; note?: string; exact?: boolean },
  ): Promise<{ buffer: Buffer; mimeType: string }> {
    const res = await this.db.query<{
      name: string;
      upi_id: string | null;
      upi_qr_storage_key: string | null;
    }>(
      `SELECT name, upi_id, upi_qr_storage_key FROM shops WHERE slug = $1`,
      [slug],
    );
    if (res.rowCount === 0) {
      throw new NotFoundException('Shop not found.');
    }
    const shop = res.rows[0];
    const cleanUpiId = shop.upi_id?.trim() || '';
    const parsedAmount = opts?.amount ? Number(opts.amount) : 0;
    const shouldGenerateExact =
      Boolean(cleanUpiId) &&
      (!shop.upi_qr_storage_key || Boolean(opts?.exact));

    if (shouldGenerateExact) {
      const cleanName =
        shop.name
          .replace(/[^a-zA-Z0-9 ._-]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 50) || 'PrinttHub Shop';
      const queryParts = [
        `pa=${encodeURIComponent(cleanUpiId)}`,
        `pn=${encodeURIComponent(cleanName)}`,
        'cu=INR',
      ];
      if (Number.isFinite(parsedAmount) && parsedAmount > 0) {
        queryParts.push(`am=${parsedAmount.toFixed(2)}`);
      }
      const cleanNote = opts?.note
        ?.replace(/[^a-zA-Z0-9 ._-]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 40);
      if (cleanNote) {
        queryParts.push(`tn=${encodeURIComponent(cleanNote)}`);
        queryParts.push(`tr=${encodeURIComponent(cleanNote)}`);
      } else {
        queryParts.push(`tr=${encodeURIComponent(`PH${Date.now().toString(36).toUpperCase()}`)}`);
      }
      queryParts.push('mc=5999');
      queryParts.push('mode=02');
      const upiUri = `upi://pay?${queryParts.join('&')}`;
      const buffer = await QRCode.toBuffer(upiUri, {
        width: 380,
        margin: 2,
        color: { dark: '#0F172A', light: '#FFFFFF' },
      });
      return { buffer, mimeType: 'image/png' };
    }

    if (!shop.upi_qr_storage_key) {
      throw new NotFoundException('Shop UPI QR not configured.');
    }
    const buffer = await this.storage.getPublicAssetObject(
      shop.upi_qr_storage_key,
    );
    const mimeType = shop.upi_qr_storage_key.toLowerCase().endsWith('.jpg')
      ? 'image/jpeg'
      : 'image/png';
    return { buffer, mimeType };
  }

  async getShopDashboardState(shopId: string) {
    const shopRes = await this.db.query(`SELECT * FROM shops WHERE id = $1`, [
      shopId,
    ]);
    if (shopRes.rowCount === 0) {
      throw new NotFoundException('Shop not found.');
    }
    const shop = shopRes.rows[0];
    const pricingRes = await this.db.query(
      `SELECT * FROM shop_pricing WHERE shop_id = $1`,
      [shopId],
    );
    const subRes = await this.db.query(
      `SELECT * FROM subscriptions WHERE shop_id = $1`,
      [shopId],
    );

    const overviewRes = await this.db.query<{
      today_orders: string;
      pending_orders: string;
      printing_orders: string;
      completed_orders: string;
      today_revenue: string;
      total_revenue: string;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE created_at >= DATE_TRUNC('day', NOW()))::text AS today_orders,
         COUNT(*) FILTER (WHERE status IN ('pending', 'awaiting_payment_verification', 'payment_pending'))::text AS pending_orders,
         COUNT(*) FILTER (WHERE status IN ('accepted', 'queued', 'printing'))::text AS printing_orders,
         COUNT(*) FILTER (WHERE status IN ('printed', 'ready_for_pickup', 'collected'))::text AS completed_orders,
         COALESCE(SUM(total_amount) FILTER (WHERE created_at >= DATE_TRUNC('day', NOW()) AND status NOT IN ('rejected', 'cancelled', 'expired')), 0)::text AS today_revenue,
         COALESCE(SUM(total_amount) FILTER (WHERE status NOT IN ('rejected', 'cancelled', 'expired')), 0)::text AS total_revenue
       FROM orders
       WHERE shop_id = $1`,
      [shopId],
    );

    const printerStatsRes = await this.db.query<{
      total: string;
      online: string;
      simulated: string;
    }>(
      `SELECT
         COUNT(*)::text AS total,
         COUNT(*) FILTER (WHERE status = 'online' AND is_enabled = true)::text AS online,
         COUNT(*) FILTER (WHERE is_simulated = true)::text AS simulated
       FROM printers
       WHERE shop_id = $1`,
      [shopId],
    );

    const agentRes = await this.db.query<{
      id: string;
      device_name: string;
      os_info: string | null;
      agent_version: string | null;
      status: string;
      last_heartbeat_at: string | null;
    }>(
      `SELECT id, device_name, os_info, agent_version,
              CASE
                WHEN status = 'online' AND (last_heartbeat_at IS NULL OR last_heartbeat_at < NOW() - INTERVAL '3 minutes')
                THEN 'offline'
                ELSE status
              END AS status,
              last_heartbeat_at
       FROM devices
       WHERE shop_id = $1 AND status != 'revoked'
       ORDER BY last_heartbeat_at DESC NULLS LAST`,
      [shopId],
    );

    const agentOnline = agentRes.rows.some((d) => d.status === 'online');
    const lastHeartbeatAt =
      agentRes.rows.find((d) => Boolean(d.last_heartbeat_at))
        ?.last_heartbeat_at || null;

    const shopUrl = `${this.env.appPublicUrl}/shop/${shop.slug}`;
    const qrDataUrl = await QRCode.toDataURL(shopUrl, {
      width: 360,
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    });

    return {
      shop: {
        ...shop,
        shopUrl,
        qrDataUrl,
        logoUrl: shop.logo_storage_key
          ? `${this.env.apiPublicUrl}/shops/public/${shop.slug}/logo`
          : null,
        hasStaticUpiQr: Boolean(shop.upi_qr_storage_key),
        upiQrUrl:
          shop.upi_qr_storage_key || shop.upi_id
            ? `${this.env.apiPublicUrl}/shops/public/${shop.slug}/upi-qr`
            : null,
      },
      pricing: this.formatPricingRow(pricingRes.rows[0]),
      subscription: subRes.rows[0] || null,
      overview: {
        todayOrders: Number(overviewRes.rows[0].today_orders),
        pendingOrders: Number(overviewRes.rows[0].pending_orders),
        printingOrders: Number(overviewRes.rows[0].printing_orders),
        completedOrders: Number(overviewRes.rows[0].completed_orders),
        todayRevenue: Number(overviewRes.rows[0].today_revenue),
        totalRevenue: Number(overviewRes.rows[0].total_revenue),
        printersTotal: Number(printerStatsRes.rows[0].total),
        printersOnline: Number(printerStatsRes.rows[0].online),
        printersSimulated: Number(printerStatsRes.rows[0].simulated),
        agentOnline,
        lastHeartbeatAt,
      },
      devices: agentRes.rows,
    };
  }

  async updateShopProfile(
    shopId: string,
    actorId: string,
    body: {
      name?: string;
      description?: string;
      address?: string;
      city?: string;
      contactPhone?: string;
      contactEmail?: string;
      brandColor?: string;
      acceptanceMode?: 'manual' | 'auto';
      cashPolicy?: 'before_printing' | 'at_pickup';
      soundAlertsEnabled?: boolean;
      upiId?: string;
      payoutUpiId?: string;
      payoutAccountHolder?: string;
      payoutBankAccount?: string;
      payoutBankIfsc?: string;
    },
  ) {
    if (body.brandColor && !/^#[0-9A-Fa-f]{6}$/.test(body.brandColor)) {
      throw new BadRequestException('Brand colour must be a 6-digit hex code like #2563EB.');
    }
    const normalizedIfsc =
      typeof body.payoutBankIfsc === 'string'
        ? body.payoutBankIfsc.trim().toUpperCase()
        : undefined;
    if (normalizedIfsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(normalizedIfsc)) {
      throw new BadRequestException(
        'Bank IFSC must be an 11-character valid code like HDFC0001234.',
      );
    }

    const res = await this.db.query(
      `UPDATE shops SET
         name = COALESCE($2, name),
         description = COALESCE($3, description),
         address = COALESCE($4, address),
         city = COALESCE($5, city),
         contact_phone = COALESCE($6, contact_phone),
         contact_email = COALESCE($7, contact_email),
         brand_color = COALESCE($8, brand_color),
         acceptance_mode = COALESCE($9, acceptance_mode),
         cash_policy = COALESCE($10, cash_policy),
         sound_alerts_enabled = COALESCE($11, sound_alerts_enabled),
         upi_id = COALESCE($12, upi_id),
         payout_upi_id = COALESCE($13, payout_upi_id),
         payout_account_holder = COALESCE($14, payout_account_holder),
         payout_bank_account = COALESCE($15, payout_bank_account),
         payout_bank_ifsc = COALESCE($16, payout_bank_ifsc),
         updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        shopId,
        body.name?.trim() || null,
        body.description ?? null,
        body.address?.trim() || null,
        body.city?.trim() ?? null,
        body.contactPhone?.trim() || null,
        body.contactEmail?.trim() ?? null,
        body.brandColor || null,
        body.acceptanceMode || null,
        body.cashPolicy || null,
        typeof body.soundAlertsEnabled === 'boolean'
          ? body.soundAlertsEnabled
          : null,
        body.upiId?.trim() ?? null,
        typeof body.payoutUpiId === 'string' ? body.payoutUpiId.trim() : null,
        typeof body.payoutAccountHolder === 'string'
          ? body.payoutAccountHolder.trim()
          : null,
        typeof body.payoutBankAccount === 'string'
          ? body.payoutBankAccount.trim()
          : null,
        typeof normalizedIfsc === 'string' ? normalizedIfsc : null,
      ],
    );

    await this.audit.log({
      actorType: 'shopkeeper',
      actorId,
      shopId,
      action: 'shop.profile_updated',
      resourceType: 'shop',
      resourceId: shopId,
    });

    return res.rows[0];
  }

  async uploadShopImageAsset(
    shopId: string,
    actorId: string,
    kind: 'logo' | 'upi_qr',
    file: Express.Multer.File,
    upiId?: string,
  ) {
    if (!file || !file.buffer?.length) {
      throw new BadRequestException('Image file is required.');
    }
    if (!['image/png', 'image/jpeg', 'image/jpg', 'image/webp'].includes(file.mimetype)) {
      throw new BadRequestException('Only PNG, JPG, or WebP images are supported.');
    }

    let uploadBuffer = file.buffer;
    let normalizedMime =
      file.mimetype === 'image/jpg' ? 'image/jpeg' : file.mimetype;
    if (file.mimetype === 'image/webp') {
      uploadBuffer = await sharp(file.buffer).png().toBuffer();
      normalizedMime = 'image/png';
    }
    const scan = await this.scanner.scanBuffer(uploadBuffer, normalizedMime);
    if (!scan.clean) {
      throw new BadRequestException('Uploaded image failed security check.');
    }

    const col = kind === 'logo' ? 'logo_storage_key' : 'upi_qr_storage_key';
    const existingRes = await this.db.query<Record<string, string | null>>(
      `SELECT ${col} FROM shops WHERE id = $1`,
      [shopId],
    );
    const previousKey = existingRes.rows[0]?.[col] || null;

    const ext = normalizedMime === 'image/png' ? 'png' : 'jpg';
    const key = `assets/${kind}/${shopId}-${Date.now()}.${ext}`;
    await this.storage.putPublicAssetObject(key, uploadBuffer);

    if (kind === 'logo') {
      await this.db.query(
        `UPDATE shops SET logo_storage_key = $2, updated_at = NOW() WHERE id = $1`,
        [shopId, key],
      );
    } else {
      await this.db.query(
        `UPDATE shops SET upi_qr_storage_key = $2, upi_id = COALESCE($3, upi_id), updated_at = NOW() WHERE id = $1`,
        [shopId, key, upiId?.trim() || null],
      );
    }

    if (previousKey && previousKey !== key) {
      await this.storage.deleteObject(previousKey).catch(() => undefined);
    }

    await this.audit.log({
      actorType: 'shopkeeper',
      actorId,
      shopId,
      action: `shop.${kind}_uploaded`,
      resourceType: 'shop',
      resourceId: shopId,
    });

    return { ok: true, storageKey: key };
  }

  async updatePricing(
    shopId: string,
    actorId: string,
    dto: Partial<ShopPricingConfig>,
  ) {
    const current = await this.db.query(
      `SELECT * FROM shop_pricing WHERE shop_id = $1`,
      [shopId],
    );
    if (current.rowCount === 0) {
      throw new NotFoundException('Pricing config not found.');
    }
    const existing = this.formatPricingRow(current.rows[0]);
    const doubleSidedRates = {
      bw: Number(dto.double_sided_rates?.bw ?? existing.double_sided_rates?.bw ?? existing.rate_a4_bw),
      color: Number(
        dto.double_sided_rates?.color ??
          existing.double_sided_rates?.color ??
          existing.rate_a4_color,
      ),
    };
    const nextOtherPaperRates = {
      ...(dto.other_paper_rates ?? existing.other_paper_rates),
      A4_DOUBLE: doubleSidedRates,
    };
    const nextTemplates = {
      ...(dto.template_rates ?? existing.template_rates),
      pan: 0,
    };
    const merged: ShopPricingConfig = {
      currency: dto.currency || existing.currency,
      rate_a4_bw: dto.rate_a4_bw ?? existing.rate_a4_bw,
      rate_a4_color: dto.rate_a4_color ?? existing.rate_a4_color,
      double_sided_rates: doubleSidedRates,
      double_sided_discount_per_page:
        dto.double_sided_discount_per_page ?? existing.double_sided_discount_per_page,
      double_sided_multiplier:
        dto.double_sided_multiplier ?? existing.double_sided_multiplier,
      other_paper_rates: nextOtherPaperRates,
      template_rates: nextTemplates,
      bulk_rules: dto.bulk_rules ?? existing.bulk_rules,
      additional_copy_discount_percent:
        dto.additional_copy_discount_percent ?? existing.additional_copy_discount_percent,
      minimum_order_amount: dto.minimum_order_amount ?? existing.minimum_order_amount,
    };

    if (
      merged.rate_a4_bw < 0 ||
      merged.rate_a4_color < 0 ||
      doubleSidedRates.bw < 0 ||
      doubleSidedRates.color < 0
    ) {
      throw new BadRequestException('Rates cannot be negative.');
    }

    const res = await this.db.query(
      `UPDATE shop_pricing SET
         rate_a4_bw = $2,
         rate_a4_color = $3,
         double_sided_discount_per_page = $4,
         double_sided_multiplier = $5,
         other_paper_rates = $6::jsonb,
         template_rates = $7::jsonb,
         bulk_rules = $8::jsonb,
         additional_copy_discount_percent = $9,
         minimum_order_amount = $10,
         updated_at = NOW()
       WHERE shop_id = $1
       RETURNING *`,
      [
        shopId,
        merged.rate_a4_bw,
        merged.rate_a4_color,
        merged.double_sided_discount_per_page,
        merged.double_sided_multiplier,
        JSON.stringify(merged.other_paper_rates),
        JSON.stringify(merged.template_rates),
        JSON.stringify(merged.bulk_rules),
        merged.additional_copy_discount_percent,
        merged.minimum_order_amount,
      ],
    );

    await this.audit.log({
      actorType: 'shopkeeper',
      actorId,
      shopId,
      action: 'shop.pricing_updated',
      resourceType: 'shop_pricing',
      resourceId: shopId,
    });

    return this.formatPricingRow(res.rows[0]);
  }

  async getReports(shopId: string) {
    const dailyRes = await this.db.query(
      `SELECT TO_CHAR(DATE_TRUNC('day', created_at), 'YYYY-MM-DD') AS day,
              COUNT(*)::int AS orders,
              COALESCE(SUM(total_amount) FILTER (WHERE status NOT IN ('rejected', 'cancelled', 'expired')), 0)::numeric(10,2) AS revenue
       FROM orders
       WHERE shop_id = $1 AND created_at >= NOW() - INTERVAL '14 days'
       GROUP BY DATE_TRUNC('day', created_at)
       ORDER BY DATE_TRUNC('day', created_at) ASC`,
      [shopId],
    );

    const statusBreakdown = await this.db.query(
      `SELECT status, COUNT(*)::int AS count
       FROM orders
       WHERE shop_id = $1
       GROUP BY status`,
      [shopId],
    );

    const paymentBreakdown = await this.db.query(
      `SELECT payment_method, verification_status, COUNT(*)::int AS count, COALESCE(SUM(amount), 0)::numeric(10,2) AS total
       FROM payments
       WHERE shop_id = $1
       GROUP BY payment_method, verification_status`,
      [shopId],
    );

    const templateBreakdown = await this.db.query(
      `SELECT oi.template_type, COUNT(*)::int AS count, COALESCE(SUM(oi.item_price), 0)::numeric(10,2) AS total
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       WHERE o.shop_id = $1
       GROUP BY oi.template_type`,
      [shopId],
    );

    return {
      daily: dailyRes.rows,
      byStatus: statusBreakdown.rows,
      byPayment: paymentBreakdown.rows,
      byTemplate: templateBreakdown.rows,
    };
  }

  async getShopGatewayConfig(shopId: string) {
    return this.gateway.getOwnGatewayView('shop', shopId);
  }

  async saveShopGatewayConfig(
    shopId: string,
    actorId: string,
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
      scope: 'shop',
      shopId,
      actorId,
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
      actorType: 'shopkeeper',
      actorId,
      shopId,
      action: 'shop.payment_gateway_updated',
      resourceType: 'shop',
      resourceId: shopId,
      metadata: {
        provider: saved.provider,
        environment: saved.environment,
        isEnabled: saved.isEnabled,
        hasOwnKeys: Boolean(saved.keyId && saved.hasKeySecret),
      },
    });
    return saved;
  }

  async testShopGatewayConnection(
    shopId: string,
    body?: {
      provider?: GatewayProvider;
      environment?: 'sandbox' | 'production';
      keyId?: string;
      keySecret?: string;
    },
  ) {
    return this.gateway.testConnection({
      scope: 'shop',
      shopId,
      provider: body?.provider,
      environment: body?.environment,
      keyId: body?.keyId,
      keySecret: body?.keySecret,
    });
  }
}
