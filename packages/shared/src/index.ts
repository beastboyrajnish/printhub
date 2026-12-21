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

export type PaymentMethod = 'upi' | 'cash';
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

export type CardLayoutFormat = 'side_by_side' | 'top_bottom';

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

    let unitPageRate =
      item.colorMode === 'color'
        ? Number(pricing.rate_a4_color)
        : Number(pricing.rate_a4_bw);

    if (item.paperSize !== 'A4' && pricing.other_paper_rates[item.paperSize]) {
      const customPaper = pricing.other_paper_rates[item.paperSize];
      unitPageRate =
        item.colorMode === 'color'
          ? Number(customPaper.color)
          : Number(customPaper.bw);
    }

    const basePrintCost = roundCurrency(
      totalImpressions * unitPageRate * Number(pricing.double_sided_multiplier ?? 1),
    );

    const templateRate = Number(pricing.template_rates?.[item.templateType] ?? 0);
    const templateSurcharge = roundCurrency(
      item.templateType === 'normal' ? templateRate : templateRate * copies,
    );

    let duplexDiscount = 0;
    if (item.duplex === 'double' && effectivePages >= 2) {
      const sheetPairs = Math.floor(effectivePages / 2) * copies;
      duplexDiscount = roundCurrency(
        sheetPairs * Number(pricing.double_sided_discount_per_page ?? 0),
      );
    }

    let additionalCopyDiscount = 0;
    if (copies > 1 && Number(pricing.additional_copy_discount_percent ?? 0) > 0) {
      const extraCopyImpressions = effectivePages * (copies - 1);
      const extraCost = extraCopyImpressions * unitPageRate;
      additionalCopyDiscount = roundCurrency(
        (extraCost * Number(pricing.additional_copy_discount_percent)) / 100,
      );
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
    subtitle: 'Single-sheet A4 layout ready for lamination',
    status: 'coming_soon',
    defaultPaperSize: 'A4',
    defaultColorMode: 'color',
    recommendedNotes: 'Future-ready template slot; configurable by shopkeepers.',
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
