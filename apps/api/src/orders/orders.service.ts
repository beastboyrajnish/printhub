import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import {
  calculateOrderPricing,
  ColorMode,
  DuplexMode,
  PaperSize,
  parseSelectedPageCount,
  TemplateType,
} from '@printhub/shared';
import { DatabaseService } from '../database/database.service';
import { CryptoService } from '../security/crypto.service';
import { StorageService } from '../security/storage.service';
import { AuditService } from '../security/audit.service';
import { FileCleanupService } from '../security/file-cleanup.service';
import { DocumentsService, AadhaarLayoutOptions, CropRectNormalized } from '../documents/documents.service';
import { ShopsService } from '../shops/shops.service';
import { PrintersService } from '../printers/printers.service';
import { PaymentsService } from '../payments/payments.service';
import { RazorpayGatewayService } from '../payments/razorpay-gateway.service';
import { NotificationsService } from '../notifications/notifications.service';
import { getEnvConfig } from '../common/config/env';

export interface CreateOrderPayload {
  customerLabel?: string;
  customerNote?: string;
  templateType: TemplateType;
  copies: number;
  paperSize: PaperSize;
  colorMode: ColorMode;
  duplex: DuplexMode;
  selectedPages?: string;
  rotations?: Record<number, number>;
  cropData?: CropRectNormalized;
  pageOrder?: number[];
  aadhaarOptions?: AadhaarLayoutOptions;
  paymentMethod: 'upi' | 'cash' | 'razorpay' | 'cashfree' | 'phonepe' | 'paytm';
}

@Injectable()
export class OrdersService {
  private readonly env = getEnvConfig();

  constructor(
    private readonly db: DatabaseService,
    private readonly crypto: CryptoService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly cleanup: FileCleanupService,
    private readonly documents: DocumentsService,
    private readonly shops: ShopsService,
    private readonly printers: PrintersService,
    private readonly payments: PaymentsService,
    private readonly gateway: RazorpayGatewayService,
    private readonly notifications: NotificationsService,
  ) {}

  async createOrderForShop(
    slug: string,
    payload: CreateOrderPayload,
    files: {
      document?: Express.Multer.File[];
      aadhaarFront?: Express.Multer.File[];
      aadhaarBack?: Express.Multer.File[];
    },
    ipAddress?: string,
    userAgent?: string,
  ) {
    const shopRes = await this.db.query<{
      id: string;
      slug: string;
      name: string;
      status: string;
      acceptance_mode: 'manual' | 'auto';
      cash_policy: 'before_printing' | 'at_pickup';
      upi_qr_storage_key: string | null;
      upi_id: string | null;
    }>(`SELECT * FROM shops WHERE slug = $1`, [slug]);

    if (shopRes.rowCount === 0) {
      throw new NotFoundException('Printing shop not found.');
    }
    const shop = shopRes.rows[0];

    const subRes = await this.db.query<{ status: string }>(
      `SELECT status FROM subscriptions WHERE shop_id = $1`,
      [shop.id],
    );
    if (shop.status === 'suspended' || subRes.rows[0]?.status === 'suspended') {
      throw new ForbiddenException(
        'This shop is currently suspended and cannot accept new orders.',
      );
    }

    const isOnlineGateway = (method: string) =>
      method === 'razorpay' ||
      method === 'cashfree' ||
      method === 'phonepe' ||
      method === 'paytm';

    if (
      !['upi', 'cash', 'razorpay', 'cashfree', 'phonepe', 'paytm'].includes(
        payload.paymentMethod,
      )
    ) {
      throw new BadRequestException(
        'Payment method must be UPI, Cash, Cashfree, PhonePe, Paytm, or Razorpay.',
      );
    }
    if (
      isOnlineGateway(payload.paymentMethod) &&
      !(await this.gateway.getStatus(shop.id)).available
    ) {
      throw new BadRequestException(
        'Automatic online payment gateway is not configured yet. Please choose UPI QR or Cash.',
      );
    }
    if (
      payload.paymentMethod === 'upi' &&
      !shop.upi_qr_storage_key &&
      !shop.upi_id
    ) {
      throw new BadRequestException(
        'This shop has not configured UPI QR payments yet. Please choose cash.',
      );
    }

    const pricingRes = await this.db.query(
      `SELECT * FROM shop_pricing WHERE shop_id = $1`,
      [shop.id],
    );
    const pricingConfig = this.shops.formatPricingRow(pricingRes.rows[0]);

    const templateType: TemplateType = payload.templateType || 'normal';
    const isCardTemplate =
      templateType === 'aadhaar' ||
      templateType === 'id_card' ||
      templateType === 'pan';
    const isDualSideCard =
      templateType === 'aadhaar' || templateType === 'id_card';
    const copies = Math.max(1, Math.min(500, Number(payload.copies || 1)));
    const paperSize: PaperSize = isCardTemplate
      ? 'A4'
      : payload.paperSize || 'A4';
    const colorMode: ColorMode = payload.colorMode || 'bw';
    const duplex: DuplexMode = isCardTemplate
      ? 'single'
      : payload.duplex || 'single';

    let printReadyPdf: Buffer;
    let sourcePageCount = 1;
    let effectivePages = 1;
    let displayName = 'Document Print';
    const storedSourceFiles: Array<{
      role: 'source' | 'aadhaar_front' | 'aadhaar_back';
      buffer: Buffer;
      mimeType: string;
      originalName: string;
      isSensitiveAadhaar: boolean;
    }> = [];

    if (isCardTemplate) {
      const front = files.aadhaarFront?.[0];
      const back = files.aadhaarBack?.[0];
      if (!front || (isDualSideCard && !back)) {
        throw new BadRequestException(
          templateType === 'pan'
            ? 'PAN Card preset requires the PAN card image.'
            : `${templateType === 'aadhaar' ? 'Aadhaar' : 'ID Card'} preset requires both Front and Back images.`,
        );
      }
      const frontMeta = await this.documents.inspectUploadedFile(
        front.buffer,
        front.mimetype,
        front.originalname,
      );
      const backMeta =
        isDualSideCard && back
          ? await this.documents.inspectUploadedFile(
              back.buffer,
              back.mimetype,
              back.originalname,
            )
          : null;

      const built = await this.documents.buildAadhaarA4PrintReadyPdf({
        frontBuffer: front.buffer,
        frontMime: frontMeta.mimeType,
        backBuffer: back?.buffer,
        backMime: backMeta?.mimeType,
        options: {
          ...payload.aadhaarOptions,
          layoutFormat:
            templateType === 'pan'
              ? 'single_top'
              : payload.aadhaarOptions?.layoutFormat || 'side_by_side',
          aadhaarMasked:
            templateType === 'aadhaar' &&
            Boolean(payload.aadhaarOptions?.aadhaarMasked),
          colorMode,
        },
      });
      printReadyPdf = built.pdfBuffer;
      sourcePageCount = 1;
      effectivePages = 1;
      displayName =
        templateType === 'aadhaar'
          ? 'Aadhaar Card (A4 Front & Back)'
          : templateType === 'pan'
            ? 'PAN Card (A4 Print)'
            : 'College / Office ID Card (A4 Front & Back)';
      storedSourceFiles.push({
        role: 'aadhaar_front',
        buffer: front.buffer,
        mimeType: frontMeta.mimeType,
        originalName:
          templateType === 'aadhaar'
            ? 'aadhaar-front'
            : templateType === 'pan'
              ? 'pan-card'
              : 'id-card-front',
        isSensitiveAadhaar: templateType === 'aadhaar',
      });
      if (isDualSideCard && back && backMeta) {
        storedSourceFiles.push({
          role: 'aadhaar_back',
          buffer: back.buffer,
          mimeType: backMeta.mimeType,
          originalName:
            templateType === 'aadhaar' ? 'aadhaar-back' : 'id-card-back',
          isSensitiveAadhaar: templateType === 'aadhaar',
        });
      }
    } else {
      const doc = files.document?.[0];
      if (!doc) {
        throw new BadRequestException('Please upload a PDF, JPG, or PNG file.');
      }
      const meta = await this.documents.inspectUploadedFile(
        doc.buffer,
        doc.mimetype,
        doc.originalname,
      );
      sourcePageCount = meta.pageCount;
      effectivePages = parseSelectedPageCount(
        payload.selectedPages,
        sourcePageCount,
      );
      const built = await this.documents.buildNormalPrintReadyPdf({
        buffer: doc.buffer,
        mimeType: meta.mimeType,
        paperSize,
        colorMode,
        selectedPages: payload.selectedPages,
        rotations: payload.rotations,
        cropData: payload.cropData,
        pageOrder: payload.pageOrder,
      });
      printReadyPdf = built.pdfBuffer;
      effectivePages = built.effectivePageCount;
      displayName = doc.originalname.slice(0, 160);
      storedSourceFiles.push({
        role: 'source',
        buffer: doc.buffer,
        mimeType: meta.mimeType,
        originalName: doc.originalname,
        isSensitiveAadhaar: false,
      });
    }

    const priceSummary = calculateOrderPricing(pricingConfig, [
      {
        templateType,
        pageCount: sourcePageCount,
        selectedPageCount: effectivePages,
        copies,
        paperSize,
        colorMode,
        duplex,
      },
    ]);

    const rawTrackingToken = this.crypto.generateRandomToken(24);
    const trackingTokenHash = this.crypto.hashToken(rawTrackingToken);
    const rawSessionToken = this.crypto.generateRandomToken(20);
    const sessionTokenHash = this.crypto.hashToken(rawSessionToken);
    const orderCode = this.crypto.generateOrderCode();

    // Never auto-accept or enqueue an unverified online gateway or UPI QR order before payment verification
    const requiresPrePrintVerification =
      isOnlineGateway(payload.paymentMethod) || payload.paymentMethod === 'upi';
    const isAutoEligible =
      shop.acceptance_mode === 'auto' && !requiresPrePrintVerification;

    const initialStatus = isOnlineGateway(payload.paymentMethod)
      ? 'payment_pending'
      : payload.paymentMethod === 'upi'
        ? 'awaiting_payment_verification'
        : isAutoEligible
          ? 'accepted'
          : 'pending';

    const deleteAfter = new Date(
      Date.now() + this.env.abandonedOrderRetentionHours * 3600_000,
    );

    const orderId = crypto.randomUUID();
    const uploadedKeys: string[] = [];

    // Encrypt and upload all order objects in parallel outside the DB transaction to slash submit latency
    const printReadyKey = `orders/${shop.id}/${orderId}/print-ready.pdf.enc`;
    const tsBase = Date.now();
    const [encryptedReady, encryptedSources] = await Promise.all([
      this.storage.putEncryptedObject(printReadyKey, printReadyPdf).then((res) => {
        uploadedKeys.push(res.storageKey);
        return res;
      }),
      Promise.all(
        storedSourceFiles.map((sf, idx) => {
          const srcKey = `orders/${shop.id}/${orderId}/${sf.role}-${tsBase}-${idx}.enc`;
          return this.storage.putEncryptedObject(srcKey, sf.buffer).then((enc) => {
            uploadedKeys.push(enc.storageKey);
            return { sf, enc };
          });
        }),
      ),
    ]);

    let created: { orderId: string };
    try {
      created = await this.db.withTransaction(async (client) => {
        const guestRes = await client.query<{ id: string }>(
          `INSERT INTO customers_or_guest_sessions (
            shop_id, session_token_hash, display_name, user_agent, expires_at
          ) VALUES ($1, $2, $3, $4, NOW() + INTERVAL '7 days')
          RETURNING id`,
          [
            shop.id,
            sessionTokenHash,
            payload.customerLabel?.trim() || 'Walk-in Customer',
            (userAgent || '').slice(0, 240),
          ],
        );
        const guestSessionId = guestRes.rows[0].id;

        await client.query(
          `INSERT INTO orders (
            id, order_code, shop_id, guest_session_id, tracking_token_hash, customer_label,
            status, acceptance_mode, customer_note, total_amount, platform_fee,
            price_breakdown, payment_method, payment_status, accepted_at, expires_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 0.00, $11::jsonb, $12, 'unpaid', $13, NOW() + INTERVAL '48 hours')`,
          [
            orderId,
            orderCode,
            shop.id,
            guestSessionId,
            trackingTokenHash,
            payload.customerLabel?.trim() || 'Walk-in Customer',
            initialStatus,
            isAutoEligible ? 'auto' : 'manual',
            payload.customerNote?.trim() || null,
            priceSummary.totalAmount,
            JSON.stringify(priceSummary),
            payload.paymentMethod,
            isAutoEligible ? new Date().toISOString() : null,
          ],
        );

        const itemRes = await client.query<{ id: string }>(
          `INSERT INTO order_items (
            order_id, template_type, display_name, page_count, effective_pages, item_price
          ) VALUES ($1, $2, $3, $4, $5, $6)
          RETURNING id`,
          [
            orderId,
            templateType,
            displayName,
            sourcePageCount,
            effectivePages,
            priceSummary.totalAmount,
          ],
        );
        const orderItemId = itemRes.rows[0].id;

        await client.query(
          `INSERT INTO print_settings (
            order_item_id, copies, paper_size, color_mode, duplex, selected_pages,
            rotations, crop_data, page_order, aadhaar_layout, aadhaar_masked
          ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10::jsonb, $11)`,
          [
            orderItemId,
            copies,
            paperSize,
            colorMode,
            duplex,
            payload.selectedPages || 'all',
            JSON.stringify(payload.rotations || {}),
            JSON.stringify(payload.cropData || {}),
            payload.pageOrder && payload.pageOrder.length > 0
              ? payload.pageOrder
              : null,
            JSON.stringify(payload.aadhaarOptions || {}),
            Boolean(payload.aadhaarOptions?.aadhaarMasked),
          ],
        );

        await client.query(
          `INSERT INTO order_files (
            order_item_id, shop_id, file_role, storage_key, original_filename,
            mime_type, byte_size, sha256_hash, iv_hex, auth_tag_hex,
            is_sensitive_aadhaar, scan_status, delete_after
          ) VALUES ($1, $2, 'print_ready_pdf', $3, $4, 'application/pdf', $5, $6, $7, $8, $9, 'clean', $10)`,
          [
            orderItemId,
            shop.id,
            encryptedReady.storageKey,
            `${orderCode}.pdf`,
            encryptedReady.byteSize,
            encryptedReady.sha256,
            encryptedReady.ivHex,
            encryptedReady.authTagHex,
            templateType === 'aadhaar',
            deleteAfter.toISOString(),
          ],
        );

        for (const { sf, enc } of encryptedSources) {
          await client.query(
            `INSERT INTO order_files (
              order_item_id, shop_id, file_role, storage_key, original_filename,
              mime_type, byte_size, sha256_hash, iv_hex, auth_tag_hex,
              is_sensitive_aadhaar, scan_status, delete_after
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'clean', $12)`,
            [
              orderItemId,
              shop.id,
              sf.role,
              enc.storageKey,
              sf.isSensitiveAadhaar ? `${sf.role}.bin` : sf.originalName.slice(0, 200),
              sf.mimeType,
              enc.byteSize,
              enc.sha256,
              enc.ivHex,
              enc.authTagHex,
              sf.isSensitiveAadhaar,
              deleteAfter.toISOString(),
            ],
          );
        }

        await client.query(
          `INSERT INTO payments (
            order_id, shop_id, amount, payment_method, cash_rule, verification_status, provider_name
          ) VALUES ($1, $2, $3, $4, $5, 'unpaid', $6)`,
          [
            orderId,
            shop.id,
            priceSummary.totalAmount,
            payload.paymentMethod,
            payload.paymentMethod === 'cash' ? shop.cash_policy : null,
            payload.paymentMethod === 'cashfree'
              ? 'cashfree'
              : payload.paymentMethod === 'phonepe'
                ? 'phonepe'
                : payload.paymentMethod === 'paytm'
                  ? 'paytm'
                  : payload.paymentMethod === 'razorpay'
                    ? 'razorpay'
                    : payload.paymentMethod === 'upi'
                      ? 'static_upi_qr'
                      : 'shop_cash',
          ],
        );

        return { orderId };
      });
    } catch (err) {
      await Promise.all(
        uploadedKeys.map((k) => this.storage.deleteObject(k).catch(() => undefined)),
      );
      throw err;
    }

    if (isAutoEligible) {
      await this.printers.enqueueForOrder(created.orderId, shop.id);
    }

    await Promise.all([
      isOnlineGateway(payload.paymentMethod)
        ? Promise.resolve()
        : this.notifications.notifyShop({
            shopId: shop.id,
            orderId: created.orderId,
            severity: 'info',
            title: `New Print Order — ${orderCode}`,
            body: `${displayName} • ${copies}x ${paperSize} ${colorMode.toUpperCase()} • ₹${priceSummary.totalAmount.toFixed(2)} (${payload.paymentMethod.toUpperCase()})`,
            event: 'order.created',
            payload: {
              orderId: created.orderId,
              orderCode,
              documentType: templateType,
              preferences: `${copies} copies • ${paperSize} • ${colorMode.toUpperCase()} • ${duplex}`,
              totalPrice: priceSummary.totalAmount,
              paymentMethod: payload.paymentMethod,
              paymentStatus: 'unpaid',
              status: isAutoEligible ? 'queued' : initialStatus,
            },
          }),
      this.audit.log({
        actorType: 'customer_guest',
        shopId: shop.id,
        action: 'order.created',
        resourceType: 'order',
        resourceId: created.orderId,
        ipAddress,
        metadata: {
          templateType,
          paymentMethod: payload.paymentMethod,
          totalAmount: priceSummary.totalAmount,
          isSensitiveAadhaar: templateType === 'aadhaar',
        },
      }),
    ]);

    return {
      orderId: created.orderId,
      orderCode,
      trackingToken: rawTrackingToken,
      trackingUrl: `${this.env.appPublicUrl}/track/${rawTrackingToken}`,
      status: isAutoEligible ? 'queued' : initialStatus,
      paymentMethod: payload.paymentMethod,
      paymentStatus: 'unpaid',
      cashPolicy: shop.cash_policy,
      totalAmount: priceSummary.totalAmount,
      priceBreakdown: priceSummary,
    };
  }

  async trackOrderByToken(trackingToken: string) {
    const tokenHash = this.crypto.hashToken(trackingToken);
    const res = await this.db.query(
      `SELECT o.id, o.order_code, o.customer_label, o.status, o.rejection_reason,
              o.customer_note, o.total_amount, o.platform_fee, o.price_breakdown,
              o.payment_method, o.payment_status, o.accepted_at, o.printed_at,
              o.ready_at, o.collected_at, o.created_at,
              s.slug AS shop_slug, s.name AS shop_name, s.address AS shop_address,
              s.contact_phone AS shop_phone, s.brand_color AS shop_brand_color,
              s.upi_id, s.upi_qr_storage_key, s.cash_policy,
              p.verification_status, p.customer_reference, p.verification_note,
              p.refund_instructions, p.payment_timestamp, p.verification_timestamp,
              p.provider_name, p.gateway_order_id, p.gateway_payment_id, p.gateway_refund_id,
              p.gateway_source, p.settlement_status, p.settlement_due_at,
              p.settled_at, p.settlement_reference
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
    const itemsRes = await this.db.query(
      `SELECT oi.id, oi.template_type, oi.display_name, oi.page_count, oi.effective_pages, oi.item_price,
              ps.copies, ps.paper_size, ps.color_mode, ps.duplex, ps.aadhaar_masked
       FROM order_items oi
       JOIN print_settings ps ON ps.order_item_id = oi.id
       WHERE oi.order_id = $1`,
      [order.id],
    );

    const filesRes = await this.db.query<{
      total_files: string;
      active_files: string;
      is_sensitive_aadhaar: boolean;
      delete_after: string;
      deleted_at: string | null;
    }>(
      `SELECT COUNT(*)::text AS total_files,
              COUNT(*) FILTER (WHERE of.deleted_at IS NULL)::text AS active_files,
              BOOL_OR(of.is_sensitive_aadhaar) AS is_sensitive_aadhaar,
              MAX(of.delete_after) AS delete_after,
              MAX(of.deleted_at) AS deleted_at
       FROM order_files of
       JOIN order_items oi ON oi.id = of.order_item_id
       WHERE oi.order_id = $1`,
      [order.id],
    );

    const fMeta = filesRes.rows[0];

    return {
      order: {
        id: order.id,
        orderCode: order.order_code,
        customerLabel: order.customer_label,
        status: order.status,
        rejectionReason: order.rejection_reason,
        customerNote: order.customer_note,
        totalAmount: Number(order.total_amount),
        platformFee: Number(order.platform_fee),
        priceBreakdown: order.price_breakdown,
        paymentMethod: order.payment_method,
        paymentStatus: order.payment_status,
        acceptedAt: order.accepted_at,
        printedAt: order.printed_at,
        readyAt: order.ready_at,
        collectedAt: order.collected_at,
        createdAt: order.created_at,
      },
      shop: {
        slug: order.shop_slug,
        name: order.shop_name,
        address: order.shop_address,
        contactPhone: order.shop_phone,
        brandColor: order.shop_brand_color,
        upiId: order.upi_id,
        hasStaticUpiQr: Boolean(order.upi_qr_storage_key),
        upiQrUrl:
          order.upi_qr_storage_key || order.upi_id
            ? `${this.env.apiPublicUrl}/shops/public/${order.shop_slug}/upi-qr`
            : null,
        cashPolicy: order.cash_policy,
      },
      payment: {
        verificationStatus: order.verification_status,
        customerReference: order.customer_reference,
        verificationNote: order.verification_note,
        refundInstructions: order.refund_instructions,
        paymentTimestamp: order.payment_timestamp,
        verificationTimestamp: order.verification_timestamp,
        providerName: order.provider_name,
        gatewayOrderId: order.gateway_order_id,
        gatewayPaymentId: order.gateway_payment_id,
        gatewayRefundId: order.gateway_refund_id,
        gatewaySource: order.gateway_source,
        settlementStatus: order.settlement_status,
        settlementDueAt: order.settlement_due_at,
        settledAt: order.settled_at,
        settlementReference: order.settlement_reference,
      },
      items: itemsRes.rows,
      privacy: {
        totalFiles: Number(fMeta.total_files),
        activeFilesRemaining: Number(fMeta.active_files),
        isSensitiveAadhaar: Boolean(fMeta.is_sensitive_aadhaar),
        scheduledDeleteAfter: fMeta.delete_after,
        allFilesDeleted: Number(fMeta.active_files) === 0,
        policySummary:
          'Files are AES-256 encrypted at rest and deleted immediately after confirmed printing (or within 30 minutes as fallback).',
      },
    };
  }

  async cancelByToken(trackingToken: string) {
    const tokenHash = this.crypto.hashToken(trackingToken);
    const res = await this.db.query<{
      id: string;
      shop_id: string;
      order_code: string;
      status: string;
    }>(
      `SELECT id, shop_id, order_code, status FROM orders WHERE tracking_token_hash = $1`,
      [tokenHash],
    );
    if (res.rowCount === 0) {
      throw new NotFoundException('Order not found.');
    }
    const order = res.rows[0];
    if (!['pending', 'payment_pending', 'awaiting_payment_verification'].includes(order.status)) {
      throw new BadRequestException(
        'Order has already been accepted or printed and cannot be cancelled by customer.',
      );
    }

    await this.db.query(
      `UPDATE orders SET status = 'cancelled', updated_at = NOW() WHERE id = $1`,
      [order.id],
    );
    await this.cleanup.deleteOrderFilesImmediately(order.id, 'customer_cancelled');

    await this.notifications.notifyShop({
      shopId: order.shop_id,
      orderId: order.id,
      severity: 'warning',
      title: `Order Cancelled — ${order.order_code}`,
      body: 'Customer cancelled the order before acceptance. Uploaded files have been shredded.',
      event: 'order.updated',
      payload: { orderId: order.id, orderCode: order.order_code, status: 'cancelled' },
    });

    return { ok: true, status: 'cancelled' };
  }

  async submitComplaintByToken(
    trackingToken: string,
    body: { category: string; description: string; contactInfo?: string },
  ) {
    if (!body.description?.trim()) {
      throw new BadRequestException('Complaint description is required.');
    }
    const tokenHash = this.crypto.hashToken(trackingToken);
    const res = await this.db.query<{
      id: string;
      shop_id: string;
      order_code: string;
    }>(
      `SELECT id, shop_id, order_code FROM orders WHERE tracking_token_hash = $1`,
      [tokenHash],
    );
    if (res.rowCount === 0) {
      throw new NotFoundException('Order not found.');
    }
    const order = res.rows[0];
    const allowedCats = [
      'payment_dispute',
      'print_quality',
      'delay',
      'refund',
      'privacy',
      'other',
    ];
    const category = allowedCats.includes(body.category)
      ? body.category
      : 'other';

    const comp = await this.db.query(
      `INSERT INTO complaints (order_id, shop_id, order_code, category, description, contact_info)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, category, status, created_at`,
      [
        order.id,
        order.shop_id,
        order.order_code,
        category,
        body.description.trim().slice(0, 2000),
        body.contactInfo?.trim().slice(0, 120) || null,
      ],
    );

    return comp.rows[0];
  }

  async listOrdersForShop(shopId: string, bucket?: string) {
    let filterSql = '';
    if (bucket === 'new') {
      filterSql = `AND o.status IN ('pending', 'payment_pending', 'awaiting_payment_verification')`;
    } else if (bucket === 'active') {
      filterSql = `AND o.status IN ('accepted', 'queued', 'printing')`;
    } else if (bucket === 'completed') {
      filterSql = `AND o.status IN ('printed', 'ready_for_pickup', 'collected')`;
    } else if (bucket === 'failed') {
      filterSql = `AND o.status IN ('print_failed', 'rejected', 'cancelled', 'refund_pending', 'expired')`;
    }

    const res = await this.db.query(
      `SELECT o.*,
              p.verification_status, p.customer_reference, p.verification_note, p.refund_instructions,
              pr.name AS selected_printer_name,
              (SELECT COUNT(*)::int FROM order_files of
               JOIN order_items oi ON oi.id = of.order_item_id
               WHERE oi.order_id = o.id AND of.deleted_at IS NULL) AS active_files_count,
              (SELECT json_agg(json_build_object(
                'id', oi.id,
                'templateType', oi.template_type,
                'displayName', oi.display_name,
                'pageCount', oi.page_count,
                'effectivePages', oi.effective_pages,
                'itemPrice', oi.item_price,
                'copies', ps.copies,
                'paperSize', ps.paper_size,
                'colorMode', ps.color_mode,
                'duplex', ps.duplex,
                'aadhaarMasked', ps.aadhaar_masked
              ))
              FROM order_items oi
              JOIN print_settings ps ON ps.order_item_id = oi.id
              WHERE oi.order_id = o.id) AS items
       FROM orders o
       JOIN payments p ON p.order_id = o.id
       LEFT JOIN printers pr ON pr.id = o.selected_printer_id
       WHERE o.shop_id = $1 ${filterSql}
       ORDER BY o.created_at DESC
       LIMIT 150`,
      [shopId],
    );
    return res.rows;
  }

  async getOrderDetailForShop(shopId: string, orderId: string) {
    const res = await this.db.query(
      `SELECT o.*, p.verification_status, p.customer_reference, p.payment_timestamp,
              p.verification_timestamp, p.verification_note, p.refund_instructions,
              pr.name AS selected_printer_name
       FROM orders o
       JOIN payments p ON p.order_id = o.id
       LEFT JOIN printers pr ON pr.id = o.selected_printer_id
       WHERE o.id = $1 AND o.shop_id = $2`,
      [orderId, shopId],
    );
    if (res.rowCount === 0) {
      throw new NotFoundException('Order not found for this shop.');
    }

    const itemsRes = await this.db.query(
      `SELECT oi.*, ps.copies, ps.paper_size, ps.color_mode, ps.duplex,
              ps.selected_pages, ps.rotations, ps.crop_data, ps.aadhaar_masked,
              (SELECT COUNT(*)::int FROM order_files of WHERE of.order_item_id = oi.id AND of.deleted_at IS NULL) AS active_files_count
       FROM order_items oi
       JOIN print_settings ps ON ps.order_item_id = oi.id
       WHERE oi.order_id = $1`,
      [orderId],
    );

    const jobsRes = await this.db.query(
      `SELECT pj.*, pr.name AS printer_name
       FROM print_jobs pj
       LEFT JOIN printers pr ON pr.id = pj.printer_id
       WHERE pj.order_id = $1
       ORDER BY pj.created_at DESC`,
      [orderId],
    );

    return {
      order: res.rows[0],
      items: itemsRes.rows,
      printJobs: jobsRes.rows,
    };
  }

  async acceptOrder(
    shopId: string,
    orderId: string,
    actorId: string,
    actorRole: 'shopkeeper' | 'staff' | 'local_agent',
  ) {
    const res = await this.db.query<{
      id: string;
      order_code: string;
      status: string;
      payment_method: string;
      payment_status: string;
      cash_policy: string;
    }>(
      `SELECT o.id, o.order_code, o.status, o.payment_method, o.payment_status, s.cash_policy
       FROM orders o
       JOIN shops s ON s.id = o.shop_id
       WHERE o.id = $1 AND o.shop_id = $2`,
      [orderId, shopId],
    );
    if (res.rowCount === 0) {
      throw new NotFoundException('Order not found for this shop.');
    }
    const order = res.rows[0];
    if (['rejected', 'cancelled', 'collected', 'expired'].includes(order.status)) {
      throw new BadRequestException(`Cannot accept order in status "${order.status}".`);
    }
    if (
      ['razorpay', 'cashfree', 'phonepe', 'paytm', 'upi'].includes(order.payment_method) &&
      order.payment_status !== 'verified'
    ) {
      throw new BadRequestException(
        order.payment_method === 'upi'
          ? 'Cannot print a UPI order before payment is verified. Verify UPI payment first.'
          : 'Cannot accept or print an online gateway order before payment is verified.',
      );
    }

    await this.db.query(
      `UPDATE orders SET status = 'accepted', accepted_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [orderId],
    );

    const job = await this.printers.enqueueForOrder(orderId, shopId);

    await this.notifications.notifyOrder({
      shopId,
      orderId,
      orderCode: order.order_code,
      title: 'Order Accepted & Queued',
      body: 'Your order has been accepted by the shop and added to the print queue.',
      event: 'order.updated',
      payload: { status: 'queued' },
    });

    await this.audit.log({
      actorType: actorRole,
      actorId,
      shopId,
      action: 'order.accepted',
      resourceType: 'order',
      resourceId: orderId,
    });

    return { ok: true, status: 'queued', printJob: job };
  }

  async rejectOrder(
    shopId: string,
    orderId: string,
    actorId: string,
    actorRole: 'shopkeeper' | 'staff' | 'local_agent',
    reason?: string,
  ) {
    const cleanReason = reason?.trim() || 'Rejected by shopkeeper';

    const res = await this.db.query<{
      id: string;
      order_code: string;
      payment_method: string;
      payment_status: string;
      total_amount: string;
      customer_reference: string | null;
    }>(
      `SELECT o.id, o.order_code, o.payment_method, o.payment_status, o.total_amount, p.customer_reference
       FROM orders o
       JOIN payments p ON p.order_id = o.id
       WHERE o.id = $1 AND o.shop_id = $2`,
      [orderId, shopId],
    );
    if (res.rowCount === 0) {
      throw new NotFoundException('Order not found for this shop.');
    }
    const order = res.rows[0];

    const autoGatewayRefund =
      ['razorpay', 'cashfree', 'phonepe', 'paytm'].includes(order.payment_method) &&
      order.payment_status === 'verified';
    const needsManualRefund =
      order.payment_method === 'upi' &&
      ['reported', 'verified'].includes(order.payment_status);

    let nextOrderStatus = needsManualRefund ? 'refund_pending' : 'rejected';
    let refundInstructions = needsManualRefund
      ? this.payments.createManualRefundInstructions(
          Number(order.total_amount),
          order.customer_reference,
        )
      : null;

    await this.db.withTransaction(async (client) => {
      await client.query(
        `UPDATE orders
         SET status = $2,
             rejection_reason = $3,
             payment_status = CASE WHEN $4 THEN 'refund_pending' ELSE payment_status END,
             updated_at = NOW()
         WHERE id = $1`,
        [orderId, nextOrderStatus, cleanReason, needsManualRefund],
      );

      if (needsManualRefund) {
        await client.query(
          `UPDATE payments
           SET verification_status = 'refund_pending',
               refund_instructions = $2,
               updated_at = NOW()
           WHERE order_id = $1`,
          [orderId, refundInstructions],
        );
      }

      await client.query(
        `UPDATE print_jobs SET status = 'cancelled', updated_at = NOW() WHERE order_id = $1 AND status IN ('queued', 'paused')`,
        [orderId],
      );
    });

    if (autoGatewayRefund) {
      try {
        const refunded = await this.payments.issueAutomaticRazorpayRefund({
          orderId,
          shopId,
          actorType: actorRole,
          actorId,
          reason: cleanReason,
        });
        refundInstructions = refunded.refundInstructions;
      } catch {
        nextOrderStatus = 'refund_pending';
        refundInstructions = `Automatic gateway refund could not complete immediately; Admin can retry refund in Payment Records.`;
      }
    }

    await this.cleanup.deleteOrderFilesImmediately(orderId, 'order_rejected');

    await this.notifications.notifyOrder({
      shopId,
      orderId,
      orderCode: order.order_code,
      title: autoGatewayRefund
        ? 'Order Rejected — Automatic Refund Initiated'
        : needsManualRefund
          ? 'Order Rejected — Refund Pending'
          : 'Order Rejected',
      body: refundInstructions ? `${cleanReason} — ${refundInstructions}` : cleanReason,
      event: 'order.updated',
      payload: {
        status: nextOrderStatus,
        rejectionReason: cleanReason,
        refundInstructions,
      },
    });

    await this.audit.log({
      actorType: actorRole,
      actorId,
      shopId,
      action: 'order.rejected',
      resourceType: 'order',
      resourceId: orderId,
      metadata: { needsManualRefund },
    });

    return { ok: true, status: nextOrderStatus, refundInstructions };
  }

  async markPrintedManually(
    shopId: string,
    orderId: string,
    actorId: string,
    actorRole: 'shopkeeper' | 'staff',
  ) {
    const res = await this.db.query<{ id: string; order_code: string }>(
      `SELECT id, order_code FROM orders WHERE id = $1 AND shop_id = $2`,
      [orderId, shopId],
    );
    if (res.rowCount === 0) {
      throw new NotFoundException('Order not found.');
    }

    await this.db.withTransaction(async (client) => {
      await client.query(
        `UPDATE orders SET status = 'printed', printed_at = NOW(), updated_at = NOW() WHERE id = $1`,
        [orderId],
      );
      await client.query(
        `UPDATE print_jobs
         SET status = 'completed', completed_at = NOW(), updated_at = NOW()
         WHERE order_id = $1 AND status != 'cancelled'`,
        [orderId],
      );
    });

    // Privacy mandate: delete files immediately on confirmed printing
    const deletedCount = await this.cleanup.deleteOrderFilesImmediately(
      orderId,
      'printed_confirmed_manual',
    );

    await this.notifications.notifyOrder({
      shopId,
      orderId,
      orderCode: res.rows[0].order_code,
      title: 'Printed',
      body: 'Your documents have been printed and uploaded files have been deleted for privacy.',
      event: 'order.updated',
      payload: { status: 'printed' },
    });

    await this.audit.log({
      actorType: actorRole,
      actorId,
      shopId,
      action: 'order.printed_manual',
      resourceType: 'order',
      resourceId: orderId,
      metadata: { deletedFiles: deletedCount },
    });

    return { ok: true, status: 'printed', deletedFiles: deletedCount };
  }

  async markReadyForPickup(shopId: string, orderId: string, actorId: string) {
    const res = await this.db.query<{ id: string; order_code: string }>(
      `UPDATE orders SET status = 'ready_for_pickup', ready_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND shop_id = $2
       RETURNING id, order_code`,
      [orderId, shopId],
    );
    if (res.rowCount === 0) throw new NotFoundException('Order not found.');

    await this.notifications.notifyOrder({
      shopId,
      orderId,
      orderCode: res.rows[0].order_code,
      title: 'Ready for Pickup',
      body: 'Your prints are ready! Please collect them from the shop counter.',
      event: 'order.updated',
      payload: { status: 'ready_for_pickup' },
    });

    await this.audit.log({
      actorType: 'shopkeeper',
      actorId,
      shopId,
      action: 'order.ready_for_pickup',
      resourceType: 'order',
      resourceId: orderId,
    });

    return { ok: true, status: 'ready_for_pickup' };
  }

  async markCollected(shopId: string, orderId: string, actorId: string) {
    const res = await this.db.query<{ id: string; order_code: string }>(
      `UPDATE orders SET status = 'collected', collected_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND shop_id = $2
       RETURNING id, order_code`,
      [orderId, shopId],
    );
    if (res.rowCount === 0) throw new NotFoundException('Order not found.');

    await this.cleanup.deleteOrderFilesImmediately(orderId, 'order_collected');

    await this.notifications.notifyOrder({
      shopId,
      orderId,
      orderCode: res.rows[0].order_code,
      title: 'Order Collected',
      body: 'Thank you for using PrinttHub!',
      event: 'order.updated',
      payload: { status: 'collected' },
    });

    await this.audit.log({
      actorType: 'shopkeeper',
      actorId,
      shopId,
      action: 'order.collected',
      resourceType: 'order',
      resourceId: orderId,
    });

    return { ok: true, status: 'collected' };
  }

  async deleteOrder(
    shopId: string,
    orderId: string,
    actorId: string,
    actorRole: 'shopkeeper' | 'staff',
  ) {
    const existing = await this.db.query<{ id: string; order_code: string }>(
      `SELECT id, order_code FROM orders WHERE id = $1 AND shop_id = $2`,
      [orderId, shopId],
    );
    if (existing.rowCount === 0) {
      throw new NotFoundException('Order not found.');
    }

    await this.cleanup.deleteOrderFilesImmediately(orderId, 'deleted_by_shop');

    await this.db.query(`DELETE FROM orders WHERE id = $1 AND shop_id = $2`, [
      orderId,
      shopId,
    ]);

    await this.audit.log({
      actorType: actorRole,
      actorId,
      shopId,
      action: 'order.deleted',
      resourceType: 'order',
      resourceId: orderId,
      metadata: { orderCode: existing.rows[0].order_code },
    });

    return { ok: true, deletedId: orderId };
  }

  async clearOrdersBucket(
    shopId: string,
    bucket: 'active_completed' | 'active' | 'failed',
    actorId: string,
    actorRole: 'shopkeeper' | 'staff',
  ) {
    let statuses: string[];
    if (bucket === 'active_completed') {
      statuses = ['printed', 'ready_for_pickup', 'collected'];
    } else if (bucket === 'active') {
      statuses = ['accepted', 'queued', 'printing', 'printed', 'ready_for_pickup'];
    } else if (bucket === 'failed') {
      statuses = [
        'print_failed',
        'rejected',
        'cancelled',
        'refund_pending',
        'expired',
      ];
    } else {
      throw new BadRequestException('Invalid order clear bucket.');
    }

    const targets = await this.db.query<{ id: string }>(
      `SELECT id FROM orders WHERE shop_id = $1 AND status = ANY($2::text[])`,
      [shopId, statuses],
    );

    const ids = targets.rows.map((r) => r.id);
    for (const id of ids) {
      await this.cleanup.deleteOrderFilesImmediately(id, `cleared_${bucket}`);
    }

    if (ids.length > 0) {
      await this.db.query(
        `DELETE FROM orders WHERE shop_id = $1 AND id = ANY($2::uuid[])`,
        [shopId, ids],
      );
    }

    await this.audit.log({
      actorType: actorRole,
      actorId,
      shopId,
      action: 'orders.bucket_cleared',
      resourceType: 'order',
      metadata: { bucket, deletedCount: ids.length },
    });

    return { ok: true, deletedCount: ids.length };
  }
}
