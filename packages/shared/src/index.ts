export type UserRole = 'shopkeeper' | 'staff' | 'admin';

export type ShopStatus = 'pending_verification' | 'active' | 'suspended';
export type AcceptanceMode = 'manual' | 'auto';
export type CashPolicy = 'before_printing' | 'at_pickup';
export type PrintingControlState = 'running' | 'paused' | 'emergency_stopped';

export type OrderStatus =
  | 'pending'
  | 'awaiting_payment_verification'
  | 'accepted'
  | 'queued'
  | 'printing'
  | 'printed'
  | 'ready_for_pickup'
  | 'collected'
  | 'rejected'
  | 'cancelled'
  | 'payment_pending'
  | 'refund_pending'
  | 'print_failed'
  | 'expired';

export type GatewayProvider = 'razorpay' | 'cashfree' | 'phonepe' | 'paytm';
export type GatewayEnvironment = 'sandbox' | 'production';
export type PaymentMethod = 'upi' | 'cash' | 'razorpay' | 'cashfree' | 'phonepe' | 'paytm';
export type PaymentVerificationStatus =
  | 'unpaid'
  | 'reported'
  | 'verified'
  | 'rejected'
  | 'refund_pending'
  | 'refunded';

export type PrintJobStatus =
  | 'queued'
  | 'dispatched'
  | 'printing'
  | 'completed'
  | 'failed'
  | 'paused'
  | 'cancelled';

export type PrinterStatus = 'online' | 'offline' | 'busy' | 'error' | 'unknown';
export type PrinterConnectionType = 'usb' | 'lan' | 'wifi' | 'manual';

export type SubscriptionStatus =
  | 'trial'
  | 'active'
  | 'grace_period'
  | 'suspended'
  | 'cancelled';

export type TemplateType =
  | 'normal'
  | 'aadhaar'
  | 'pan'
  | 'id_card'
  | 'passport_photo';

export type CardLayoutFormat = 'side_by_side' | 'top_bottom' | 'single_top';

export interface CropRectNormalized {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AadhaarSideTransform {
  rotate?: number;
  crop?: CropRectNormalized;
  offsetX?: number;
  offsetY?: number;
  maskRect?: CropRectNormalized;
}

export interface AadhaarLayoutOptions {
  layoutFormat?: CardLayoutFormat;
  front?: AadhaarSideTransform;
  back?: AadhaarSideTransform;
  aadhaarMasked?: boolean;
  colorMode?: ColorMode;
}

export interface CardSheetPlacement {
  layoutFormat: CardLayoutFormat;
  fx: number;
  fy: number;
  fw: number;
  fh: number;
  bx: number;
  by: number;
  bw: number;
  bh: number;
  guideLines: Array<{ x1: number; y1: number; x2: number; y2: number }>;
}

/**
 * Computes proportional Front & Back A4 placement for both top-down canvas/SVG preview
 * and bottom-up PDF page coordinates so instant client previews match printed PDFs 1:1.
 */
export function computeCardSheetPlacement(params: {
  a4W: number;
  a4H: number;
  frontW: number;
  frontH: number;
  backW: number;
  backH: number;
  opts?: AadhaarLayoutOptions;
  yTopDown: boolean;
}): CardSheetPlacement {
  const { a4W, a4H, frontW, frontH, backW, backH, opts = {}, yTopDown } = params;
  const layoutFormat: CardLayoutFormat = opts.layoutFormat || 'side_by_side';
  const clamp = (val: number, min: number, max: number) =>
    Math.max(min, Math.min(max, val));

  const safeFW = Math.max(1, frontW);
  const safeFH = Math.max(1, frontH);
  const safeBW = Math.max(1, backW);
  const safeBH = Math.max(1, backH);

  if (layoutFormat === 'single_top') {
    const maxCardW = 300;
    const maxCardH = 210;
    const frontScale = Math.min(maxCardW / safeFW, maxCardH / safeFH);
    const fw = safeFW * frontScale;
    const fh = safeFH * frontScale;

    const frontOffsetX = clamp(opts.front?.offsetX ?? 0, -0.18, 0.18) * a4W;
    const frontOffsetY = clamp(opts.front?.offsetY ?? 0, -0.12, 0.12) * a4H;

    const fx = clamp((a4W - fw) / 2 + frontOffsetX, 24, a4W - fw - 24);
    const slotCenterFromTop = 175;
    const fy = yTopDown
      ? clamp(slotCenterFromTop - fh / 2 - frontOffsetY, 32, a4H - fh - 32)
      : clamp(a4H - slotCenterFromTop - fh / 2 + frontOffsetY, 32, a4H - fh - 32);

    const cutLineY = yTopDown
      ? Math.min(a4H - 40, fy + fh + 28)
      : Math.max(40, fy - 28);

    return {
      layoutFormat,
      fx,
      fy,
      fw,
      fh,
      bx: 0,
      by: 0,
      bw: 0,
      bh: 0,
      guideLines: [{ x1: 24, y1: cutLineY, x2: a4W - 24, y2: cutLineY }],
    };
  }

  if (layoutFormat === 'side_by_side') {
    const maxCardW = 256;
    const maxCardH = 190;
    const frontScale = Math.min(maxCardW / safeFW, maxCardH / safeFH);
    const backScale = Math.min(maxCardW / safeBW, maxCardH / safeBH);
    const fw = safeFW * frontScale;
    const fh = safeFH * frontScale;
    const bw = safeBW * backScale;
    const bh = safeBH * backScale;

    const frontOffsetX = clamp(opts.front?.offsetX ?? 0, -0.12, 0.12) * a4W;
    const frontOffsetY = clamp(opts.front?.offsetY ?? 0, -0.12, 0.12) * a4H;
    const backOffsetX = clamp(opts.back?.offsetX ?? 0, -0.12, 0.12) * a4W;
    const backOffsetY = clamp(opts.back?.offsetY ?? 0, -0.12, 0.12) * a4H;

    const halfW = a4W / 2;
    const fx = clamp((halfW - fw) / 2 + 6 + frontOffsetX, 20, halfW - fw - 10);
    const bx = clamp(
      halfW + (halfW - bw) / 2 - 6 + backOffsetX,
      halfW + 10,
      a4W - bw - 20,
    );

    const slotCenterFromTop = 165;
    const fy = yTopDown
      ? clamp(slotCenterFromTop - fh / 2 - frontOffsetY, 32, a4H - fh - 32)
      : clamp(a4H - slotCenterFromTop - fh / 2 + frontOffsetY, 32, a4H - fh - 32);
    const by = yTopDown
      ? clamp(slotCenterFromTop - bh / 2 - backOffsetY, 32, a4H - bh - 32)
      : clamp(a4H - slotCenterFromTop - bh / 2 + backOffsetY, 32, a4H - bh - 32);

    const cutLineY = yTopDown
      ? Math.min(a4H - 40, Math.max(fy + fh, by + bh) + 26)
      : Math.max(40, Math.min(fy, by) - 26);

    return {
      layoutFormat,
      fx,
      fy,
      fw,
      fh,
      bx,
      by,
      bw,
      bh,
      guideLines: [
        {
          x1: halfW,
          y1: yTopDown ? 24 : a4H - 24,
          x2: halfW,
          y2: cutLineY,
        },
        {
          x1: 20,
          y1: cutLineY,
          x2: a4W - 20,
          y2: cutLineY,
        },
      ],
    };
  }

  const maxCardW = 360;
  const maxCardH = 240;
  const frontScale = Math.min(maxCardW / safeFW, maxCardH / safeFH);
  const backScale = Math.min(maxCardW / safeBW, maxCardH / safeBH);
  const fw = safeFW * frontScale;
  const fh = safeFH * frontScale;
  const bw = safeBW * backScale;
  const bh = safeBH * backScale;

  const frontOffsetX = clamp(opts.front?.offsetX ?? 0, -0.2, 0.2) * a4W;
  const frontOffsetY = clamp(opts.front?.offsetY ?? 0, -0.15, 0.15) * a4H;
  const backOffsetX = clamp(opts.back?.offsetX ?? 0, -0.2, 0.2) * a4W;
  const backOffsetY = clamp(opts.back?.offsetY ?? 0, -0.15, 0.15) * a4H;

  const fx = clamp((a4W - fw) / 2 + frontOffsetX, 24, a4W - fw - 24);
  const bx = clamp((a4W - bw) / 2 + backOffsetX, 24, a4W - bw - 24);

  const fy = yTopDown
    ? clamp(a4H * 0.3 - fh / 2 - frontOffsetY, 36, a4H / 2 - fh - 24)
    : clamp(a4H * 0.68 - fh / 2 + frontOffsetY, a4H / 2 + 24, a4H - fh - 36);
  const by = yTopDown
    ? clamp(a4H * 0.68 - bh / 2 - backOffsetY, a4H / 2 + 24, a4H - bh - 36)
    : clamp(a4H * 0.3 - bh / 2 + backOffsetY, 36, a4H / 2 - bh - 24);

  return {
    layoutFormat,
    fx,
    fy,
    fw,
    fh,
    bx,
    by,
    bw,
    bh,
    guideLines: [{ x1: 40, y1: a4H / 2, x2: a4W - 40, y2: a4H / 2 }],
  };
}

export type PaperSize = 'A4' | 'A3' | 'Legal' | 'Letter' | 'Photo4x6';
export type ColorMode = 'bw' | 'color';
export type DuplexMode = 'single' | 'double';

export interface OtherPaperRateMap {
  [paperSize: string]: {
    bw: number;
    color: number;
  };
}

export interface BulkDiscountRule {
  minPages: number;
  discountPercent: number;
}

export interface ShopPricingConfig {
  currency: string;
  rate_a4_bw: number;
  rate_a4_color: number;
  double_sided_rates?: {
    bw: number;
    color: number;
  };
  double_sided_discount_per_page: number;
  double_sided_multiplier: number;
  other_paper_rates: OtherPaperRateMap;
  template_rates: Record<TemplateType, number>;
  bulk_rules: BulkDiscountRule[];
  additional_copy_discount_percent: number;
  minimum_order_amount: number;
}

export interface PriceCalculationItemInput {
  templateType: TemplateType;
  pageCount: number;
  selectedPageCount?: number;
  copies: number;
  paperSize: PaperSize;
  colorMode: ColorMode;
  duplex: DuplexMode;
}

export interface PriceBreakdownLine {
  itemIndex: number;
  templateType: TemplateType;
  paperSize: PaperSize;
  colorMode: ColorMode;
  duplex: DuplexMode;
  effectivePages: number;
  copies: number;
  totalImpressions: number;
  unitPageRate: number;
  basePrintCost: number;
  templateSurcharge: number;
  duplexDiscount: number;
  additionalCopyDiscount: number;
  bulkDiscount: number;
  itemTotal: number;
}

export interface OrderPriceSummary {
  currency: string;
  platformFee: number; // Always 0 per business rules
  subtotal: number;
  bulkDiscountTotal: number;
  minimumAdjustment: number;
  totalAmount: number;
  lines: PriceBreakdownLine[];
}

export function roundCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function parseSelectedPageCount(
  selectedPages: string | undefined,
  totalPages: number,
): number {
  if (!selectedPages || selectedPages.trim().toLowerCase() === 'all') {
    return Math.max(1, totalPages);
  }
  const pages = new Set<number>();
  for (const part of selectedPages.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed.includes('-')) {
      const [startStr, endStr] = trimmed.split('-');
      const start = Number(startStr);
      const end = Number(endStr);
      if (
        Number.isInteger(start) &&
        Number.isInteger(end) &&
        start >= 1 &&
        end >= start
      ) {
        for (let p = start; p <= Math.min(end, totalPages); p++) {
          pages.add(p);
        }
      }
    } else {
      const single = Number(trimmed);
      if (Number.isInteger(single) && single >= 1 && single <= totalPages) {
        pages.add(single);
      }
    }
  }
  return pages.size > 0 ? pages.size : Math.max(1, totalPages);
}

/**
 * Deterministic, transparent printing price calculation using shop-specific rates.
 * Never uses global hardcoded rates; all rates come from ShopPricingConfig.
 */
export function calculateOrderPricing(
  pricing: ShopPricingConfig,
  items: PriceCalculationItemInput[],
): OrderPriceSummary {
  const lines: PriceBreakdownLine[] = [];
  let rawSubtotal = 0;
  let totalAllImpressions = 0;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const effectivePages = Math.max(1, item.selectedPageCount ?? item.pageCount);
    const copies = Math.max(1, item.copies);
    const totalImpressions = effectivePages * copies;
    totalAllImpressions += totalImpressions;

    const isFlatCardTemplate =
      item.templateType === 'aadhaar' ||
      item.templateType === 'id_card';

    let unitPageRate = 0;
    let basePrintCost = 0;
    let templateSurcharge = 0;
    let duplexDiscount = 0;
    let additionalCopyDiscount = 0;

    if (isFlatCardTemplate) {
      // Aadhaar and College/Office ID share the same flat template rate per copy
      // without adding A4 B&W or Colour page charges on top.
      const sharedCardRate = Number(pricing.template_rates?.aadhaar ?? 0);
      templateSurcharge = roundCurrency(sharedCardRate * copies);
    } else {
      unitPageRate =
        item.colorMode === 'color'
          ? Number(pricing.rate_a4_color)
          : Number(pricing.rate_a4_bw);

      if (item.paperSize === 'A4' && item.duplex === 'double' && pricing.double_sided_rates) {
        unitPageRate =
          item.colorMode === 'color'
            ? Number(pricing.double_sided_rates.color)
            : Number(pricing.double_sided_rates.bw);
      } else if (item.paperSize !== 'A4' && pricing.other_paper_rates[item.paperSize]) {
        const customPaper = pricing.other_paper_rates[item.paperSize];
        unitPageRate =
          item.colorMode === 'color'
            ? Number(customPaper.color)
            : Number(customPaper.bw);
      }

      basePrintCost = roundCurrency(
        totalImpressions * unitPageRate * Number(pricing.double_sided_multiplier ?? 1),
      );

      // PAN card uses normal B&W / Colour per-page pricing (no extra template surcharge)
      const templateRate =
        item.templateType === 'pan'
          ? 0
          : Number(pricing.template_rates?.[item.templateType] ?? 0);
      templateSurcharge = roundCurrency(templateRate);

      if (
        !pricing.double_sided_rates &&
        item.duplex === 'double' &&
        effectivePages >= 2
      ) {
        const sheetPairs = Math.floor(effectivePages / 2) * copies;
        duplexDiscount = roundCurrency(
          sheetPairs * Number(pricing.double_sided_discount_per_page ?? 0),
        );
      }

      if (copies > 1 && Number(pricing.additional_copy_discount_percent ?? 0) > 0) {
        const extraCopyImpressions = effectivePages * (copies - 1);
        const extraCost = extraCopyImpressions * unitPageRate;
        additionalCopyDiscount = roundCurrency(
          (extraCost * Number(pricing.additional_copy_discount_percent)) / 100,
        );
      }
    }

    const lineBeforeBulk = Math.max(
      0,
      roundCurrency(
        basePrintCost + templateSurcharge - duplexDiscount - additionalCopyDiscount,
      ),
    );

    rawSubtotal = roundCurrency(rawSubtotal + lineBeforeBulk);
    lines.push({
      itemIndex: i,
      templateType: item.templateType,
      paperSize: item.paperSize,
      colorMode: item.colorMode,
      duplex: item.duplex,
      effectivePages,
      copies,
      totalImpressions,
      unitPageRate: roundCurrency(unitPageRate),
      basePrintCost,
      templateSurcharge,
      duplexDiscount,
      additionalCopyDiscount,
      bulkDiscount: 0,
      itemTotal: lineBeforeBulk,
    });
  }

  let bestDiscountPercent = 0;
  for (const rule of pricing.bulk_rules ?? []) {
    if (
      totalAllImpressions >= Number(rule.minPages) &&
      Number(rule.discountPercent) > bestDiscountPercent
    ) {
      bestDiscountPercent = Number(rule.discountPercent);
    }
  }

  let bulkDiscountTotal = 0;
  if (bestDiscountPercent > 0) {
    for (const line of lines) {
      const lineDiscount = roundCurrency((line.itemTotal * bestDiscountPercent) / 100);
      line.bulkDiscount = lineDiscount;
      line.itemTotal = Math.max(0, roundCurrency(line.itemTotal - lineDiscount));
      bulkDiscountTotal = roundCurrency(bulkDiscountTotal + lineDiscount);
    }
  }

  const discountedTotal = roundCurrency(
    lines.reduce((acc, l) => acc + l.itemTotal, 0),
  );
  const minOrder = Number(pricing.minimum_order_amount ?? 0);
  const minimumAdjustment =
    discountedTotal > 0 && discountedTotal < minOrder
      ? roundCurrency(minOrder - discountedTotal)
      : 0;

  return {
    currency: pricing.currency || 'INR',
    platformFee: 0,
    subtotal: rawSubtotal,
    bulkDiscountTotal,
    minimumAdjustment,
    totalAmount: roundCurrency(discountedTotal + minimumAdjustment),
    lines,
  };
}

export interface QuickPrintTemplateMeta {
  type: TemplateType;
  title: string;
  subtitle: string;
  status: 'active' | 'coming_soon';
  defaultPaperSize: PaperSize;
  defaultColorMode: ColorMode;
  recommendedNotes: string;
}

export const QUICK_PRINT_TEMPLATES: QuickPrintTemplateMeta[] = [
  {
    type: 'normal',
    title: 'Normal Document Print',
    subtitle: 'PDF, JPG, or PNG with page range, rotate, crop & reorder',
    status: 'active',
    defaultPaperSize: 'A4',
    defaultColorMode: 'bw',
    recommendedNotes: 'Ideal for notes, assignments, forms, and invoices.',
  },
  {
    type: 'aadhaar',
    title: 'Aadhaar Card Print (Front + Back)',
    subtitle: 'Side-by-side or stacked on A4 with privacy masking & auto-delete',
    status: 'active',
    defaultPaperSize: 'A4',
    defaultColorMode: 'color',
    recommendedNotes: 'Maintains exact ID proportions without stretching.',
  },
  {
    type: 'pan',
    title: 'PAN Card Print',
    subtitle: 'Centered on top of A4 sheet with crop & cut guide',
    status: 'active',
    defaultPaperSize: 'A4',
    defaultColorMode: 'color',
    recommendedNotes: 'Maintains exact CR80 PAN proportions without stretching.',
  },
  {
    type: 'id_card',
    title: 'College / Office ID Card',
    subtitle: 'Front & Back arranged side-by-side or stacked on single A4 sheet',
    status: 'active',
    defaultPaperSize: 'A4',
    defaultColorMode: 'color',
    recommendedNotes: 'Ideal for college, university, and office ID cards.',
  },
  {
    type: 'passport_photo',
    title: 'Passport Size Photos',
    subtitle: 'Auto-tiled 8/16 photo grid on 4x6 or A4 glossy sheet',
    status: 'coming_soon',
    defaultPaperSize: 'Photo4x6',
    defaultColorMode: 'color',
    recommendedNotes: 'Future-ready template slot for exam & visa applications.',
  },
];
