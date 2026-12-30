'use client';

import React, { use, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  calculateOrderPricing,
  CardLayoutFormat,
  ColorMode,
  DuplexMode,
  PaperSize,
  parseSelectedPageCount,
  QUICK_PRINT_TEMPLATES,
  ShopPricingConfig,
  TemplateType,
} from '@printhub/shared';
import {
  ShieldCheck,
  Upload,
  RotateCw,
  Crop,
  CreditCard,
  Banknote,
  QrCode,
  Phone,
  MapPin,
  CheckCircle2,
  AlertTriangle,
  Lock,
  Printer,
  Sparkles,
} from 'lucide-react';
import { apiFetch, resolveApiAssetUrl } from '@/lib/api';
import { optimizeImageFileForUpload } from '@/lib/canvasImage';
import { GatewayStatus, getGatewayLabel } from '@/lib/razorpay';
import { BrandLogo } from '@/components/BrandLogo';
import { PdfPreviewCanvas } from '@/components/PdfPreviewCanvas';
import { ImageCropEditor } from '@/components/ImageCropEditor';
import { CardSheetPreviewCanvas } from '@/components/CardSheetPreviewCanvas';
import { UpiAppButtons } from '@/components/UpiAppButtons';

interface PublicShopDetail {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  address: string;
  city: string;
  contactPhone: string;
  brandColor: string;
  logoUrl: string | null;
  upiId: string | null;
  hasUpiQr: boolean;
  hasStaticUpiQr?: boolean;
  upiQrUrl: string | null;
  isVerified: boolean;
  cashPolicy: 'before_printing' | 'at_pickup';
  agentOnline: boolean;
  gateway?: GatewayStatus;
  pricing: ShopPricingConfig;
  printers: Array<{
    id: string;
    name: string;
    status: string;
    is_simulated: boolean;
    supports_color: boolean;
    supports_duplex: boolean;
    paper_sizes: string[];
  }>;
}

export default function ShopQrPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);
  const router = useRouter();

  const [shop, setShop] = useState<PublicShopDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Quick Print Template selection
  const [templateType, setTemplateType] = useState<TemplateType>('normal');

  // Normal Document upload & editor state
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docPageCount, setDocPageCount] = useState(1);
  const [docImagePreviewUrl, setDocImagePreviewUrl] = useState<string | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [selectedPages, setSelectedPages] = useState('all');
  const [rotations, setRotations] = useState<Record<number, number>>({});
  const [pageOrder, setPageOrder] = useState<number[]>([]);
  const [imgCrop, setImgCrop] = useState({ x: 0, y: 0, width: 1, height: 1 });
  const [showCropControls, setShowCropControls] = useState(false);

  // Dual-side Card (Aadhaar & College/Office ID) state
  const [cardLayoutFormat, setCardLayoutFormat] =
    useState<CardLayoutFormat>('side_by_side');
  const [aadhaarFront, setAadhaarFront] = useState<File | null>(null);
  const [aadhaarBack, setAadhaarBack] = useState<File | null>(null);
  const [aadhaarFrontRotate, setAadhaarFrontRotate] = useState(0);
  const [aadhaarBackRotate, setAadhaarBackRotate] = useState(0);
  const [aadhaarFrontOffsetX, setAadhaarFrontOffsetX] = useState(0);
  const [aadhaarBackOffsetX, setAadhaarBackOffsetX] = useState(0);
  const [aadhaarFrontOffsetY, setAadhaarFrontOffsetY] = useState(0);
  const [aadhaarBackOffsetY, setAadhaarBackOffsetY] = useState(0);
  const [aadhaarFrontCrop, setAadhaarFrontCrop] = useState({
    x: 0,
    y: 0,
    width: 1,
    height: 1,
  });
  const [aadhaarBackCrop, setAadhaarBackCrop] = useState({
    x: 0,
    y: 0,
    width: 1,
    height: 1,
  });
  const [showFrontCrop, setShowFrontCrop] = useState(true);
  const [showBackCrop, setShowBackCrop] = useState(true);
  const [aadhaarMasked, setAadhaarMasked] = useState(false);

  const isDualSideCard =
    templateType === 'aadhaar' || templateType === 'id_card';
  const isSingleSideCard = templateType === 'pan';
  const isCardTemplate = isDualSideCard || isSingleSideCard;

  // Shared print preferences
  const [copiesInput, setCopiesInput] = useState('1');
  const copies = Math.max(1, Math.min(500, parseInt(copiesInput, 10) || 1));
  const [paperSize, setPaperSize] = useState<PaperSize>('A4');
  const [colorMode, setColorMode] = useState<ColorMode>('bw');
  const [duplex, setDuplex] = useState<DuplexMode>('single');
  const [customerLabel, setCustomerLabel] = useState('');
  const [customerNote, setCustomerNote] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<
    'upi' | 'cash' | 'razorpay' | 'cashfree' | 'phonepe' | 'paytm'
  >('cash');
  const [useAmountLockedQr, setUseAmountLockedQr] = useState(false);

  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setLoadError(null);
      try {
        const data = await apiFetch<PublicShopDetail>(`/shops/public/${slug}`);
        if (active) {
          setShop(data);
          if (data.gateway?.available && data.gateway?.mode === 'live') {
            setPaymentMethod(
              data.gateway.provider === 'cashfree' ||
                data.gateway.provider === 'phonepe' ||
                data.gateway.provider === 'paytm' ||
                data.gateway.provider === 'razorpay'
                ? data.gateway.provider
                : 'cashfree',
            );
          } else if (data.hasUpiQr || data.upiId) {
            setPaymentMethod('upi');
          } else if (data.gateway?.available) {
            setPaymentMethod(
              data.gateway.provider === 'cashfree' ||
                data.gateway.provider === 'phonepe' ||
                data.gateway.provider === 'paytm' ||
                data.gateway.provider === 'razorpay'
                ? data.gateway.provider
                : 'cashfree',
            );
          } else {
            setPaymentMethod('cash');
          }
        }
      } catch (err) {
        if (active) {
          setLoadError(
            err instanceof Error ? err.message : 'Unable to load shop.',
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [slug]);

  useEffect(() => {
    if (!docFile || docFile.type === 'application/pdf') {
      setDocImagePreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(docFile);
    setDocImagePreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [docFile]);

  async function handleNormalFileChange(file: File | null) {
    setSubmitError(null);
    setRotations({});
    setPageOrder([]);
    setSelectedPages('all');
    setImgCrop({ x: 0, y: 0, width: 1, height: 1 });
    if (!file) {
      setDocFile(null);
      return;
    }

    if (file.size > 25 * 1024 * 1024) {
      setSubmitError('File exceeds 25 MB upload limit.');
      setDocFile(null);
      return;
    }

    if (file.type !== 'application/pdf') {
      // Images are always 1 page; optimize large camera photos locally instead of double-uploading to /inspect
      setInspecting(true);
      try {
        const optimized = await optimizeImageFileForUpload(file, 2000, 0.84);
        setDocFile(optimized);
        setDocPageCount(1);
        setPageOrder([1]);
      } finally {
        setInspecting(false);
      }
      return;
    }

    setDocFile(file);
    setInspecting(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const info = await apiFetch<{ pageCount: number }>('/documents/inspect', {
        method: 'POST',
        body: fd,
      });
      setDocPageCount(info.pageCount);
      setPageOrder(
        Array.from({ length: info.pageCount }, (_, i) => i + 1),
      );
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'File validation failed.',
      );
      setDocFile(null);
    } finally {
      setInspecting(false);
    }
  }

  const priceSummary = useMemo(() => {
    if (!shop) return null;
    const effectivePages = isCardTemplate
      ? 1
      : parseSelectedPageCount(selectedPages, docPageCount);
    return calculateOrderPricing(shop.pricing, [
      {
        templateType,
        pageCount: isCardTemplate ? 1 : docPageCount,
        selectedPageCount: effectivePages,
        copies,
        paperSize: isCardTemplate ? 'A4' : paperSize,
        colorMode,
        duplex: isCardTemplate ? 'single' : duplex,
      },
    ]);
  }, [
    shop,
    templateType,
    isCardTemplate,
    selectedPages,
    docPageCount,
    copies,
    paperSize,
    colorMode,
    duplex,
  ]);

  async function handleSubmitOrder(e: React.FormEvent) {
    e.preventDefault();
    if (!shop) return;
    setSubmitError(null);

    if (templateType === 'normal' && !docFile) {
      setSubmitError('Please upload a PDF, JPG, or PNG document.');
      return;
    }
    if (isDualSideCard && (!aadhaarFront || !aadhaarBack)) {
      setSubmitError(
        `Please upload both Front and Back images of your ${templateType === 'aadhaar' ? 'Aadhaar card' : 'ID card'}.`,
      );
      return;
    }
    if (isSingleSideCard && !aadhaarFront) {
      setSubmitError('Please upload or scan your PAN card image.');
      return;
    }

    setSubmitting(true);
    try {
      const fd = new FormData();
      if (isCardTemplate) {
        fd.append('aadhaarFront', aadhaarFront!);
        if (isDualSideCard && aadhaarBack) {
          fd.append('aadhaarBack', aadhaarBack);
        }
      } else {
        fd.append('document', docFile!);
      }

      fd.append(
        'payload',
        JSON.stringify({
          customerLabel: customerLabel.trim() || 'Walk-in Customer',
          customerNote: customerNote.trim(),
          templateType,
          copies,
          paperSize: isCardTemplate ? 'A4' : paperSize,
          colorMode,
          duplex: isCardTemplate ? 'single' : duplex,
          selectedPages,
          rotations,
          cropData: imgCrop,
          pageOrder,
          aadhaarOptions: isCardTemplate
            ? {
                layoutFormat: isSingleSideCard ? 'single_top' : cardLayoutFormat,
                aadhaarMasked: templateType === 'aadhaar' && aadhaarMasked,
                colorMode,
                front: {
                  rotate: aadhaarFrontRotate,
                  offsetX: aadhaarFrontOffsetX,
                  offsetY: aadhaarFrontOffsetY,
                  crop: aadhaarFrontCrop,
                },
                back: isDualSideCard
                  ? {
                      rotate: aadhaarBackRotate,
                      offsetX: aadhaarBackOffsetX,
                      offsetY: aadhaarBackOffsetY,
                      crop: aadhaarBackCrop,
                    }
                  : undefined,
              }
            : undefined,
          paymentMethod,
        }),
      );

      const created = await apiFetch<{ trackingToken: string }>(
        `/orders/shop/${slug}`,
        {
          method: 'POST',
          body: fd,
        },
      );

      const isOnlineGw = ['razorpay', 'cashfree', 'phonepe', 'paytm'].includes(
        paymentMethod,
      );
      router.push(
        isOnlineGw
          ? `/track/${created.trackingToken}?autocheckout=1`
          : `/track/${created.trackingToken}`,
      );
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Order submission failed.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 text-sm text-slate-600">
        Loading shop QR page...
      </div>
    );
  }

  if (loadError || !shop) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <BrandLogo />
        <div className="mt-6 rounded-xl border border-rose-200 bg-rose-50 p-6 text-rose-800">
          <p className="font-semibold">Shop Unavailable</p>
          <p className="mt-1 text-sm">{loadError || 'Shop not found.'}</p>
        </div>
        <Link
          href="/"
          className="mt-5 inline-block text-sm font-semibold text-blue-600 hover:underline"
        >
          Back to PrinttHub
        </Link>
      </div>
    );
  }

  const brandColor = shop.brandColor || '#2563EB';

  return (
    <div className="min-h-screen bg-slate-50 pb-16">
      {/* Top Dual Identity Header */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <Link href="/">
            <BrandLogo size="sm" subtitle="Walk-in QR Print" />
          </Link>
          <div className="flex items-center gap-2 text-xs font-medium text-emerald-700">
            <ShieldCheck className="h-4 w-4" />
            ₹0 Platform Fee • No Login Needed
          </div>
        </div>
      </header>

      {/* Shop Identity Card */}
      <section className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-5xl px-4 py-5">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div className="flex items-start gap-3.5">
              {shop.logoUrl ? (
                <img
                  src={resolveApiAssetUrl(shop.logoUrl) || undefined}
                  alt={shop.name}
                  className="h-14 w-14 rounded-xl border border-slate-200 object-cover"
                />
              ) : (
                <div
                  className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl text-xl font-bold text-white"
                  style={{ backgroundColor: brandColor }}
                >
                  {shop.name.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
                    {shop.name}
                  </h1>
                  {shop.isVerified && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Verified Shop
                    </span>
                  )}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5 text-slate-400" />
                    {shop.address}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Phone className="h-3.5 w-3.5 text-slate-400" />
                    {shop.contactPhone}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 text-xs">
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <span className="text-slate-500">A4 B&W</span>
                <p className="font-bold text-slate-900">
                  ₹{shop.pricing.rate_a4_bw}/pg
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <span className="text-slate-500">A4 Colour</span>
                <p className="font-bold text-slate-900">
                  ₹{shop.pricing.rate_a4_color}/pg
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <span className="text-slate-500">Aadhaar / ID Card</span>
                <p className="font-bold text-slate-900">
                  ₹{shop.pricing.template_rates.aadhaar}
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <main className="mx-auto mt-6 max-w-5xl px-4">
        <form onSubmit={handleSubmitOrder} className="grid gap-6 lg:grid-cols-3">
          {/* Left 2 cols: Quick Print, Upload & Editor */}
          <div className="space-y-6 lg:col-span-2">
            {/* Quick Print Section */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                  <Sparkles className="h-4 w-4 text-blue-600" />
                  Quick Print Templates
                </h2>
                <span className="text-xs text-slate-500">
                  Choose what you want to print
                </span>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {QUICK_PRINT_TEMPLATES.map((tpl) => {
                  const isActive = tpl.status === 'active';
                  const isSelected = templateType === tpl.type;
                  return (
                    <button
                      key={tpl.type}
                      type="button"
                      disabled={!isActive}
                      onClick={() => {
                        setTemplateType(tpl.type);
                        setPaperSize(tpl.defaultPaperSize);
                        setColorMode(tpl.defaultColorMode);
                        if (
                          tpl.type === 'aadhaar' ||
                          tpl.type === 'pan' ||
                          tpl.type === 'id_card'
                        ) {
                          setDuplex('single');
                        }
                      }}
                      className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition ${
                        isSelected
                          ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600'
                          : isActive
                            ? 'border-slate-200 bg-white hover:border-blue-300'
                            : 'cursor-not-allowed border-slate-200 bg-slate-50 opacity-60'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          {tpl.title}
                        </span>
                        {!isActive ? (
                          <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                            Future Ready
                          </span>
                        ) : (tpl.type === 'aadhaar' || tpl.type === 'id_card') ? (
                          <span className="rounded bg-blue-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                            ₹{shop.pricing.template_rates.aadhaar ?? 20}
                          </span>
                        ) : (
                          tpl.type === 'pan' && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                              B&amp;W ₹{shop.pricing.rate_a4_bw} / Colour ₹
                              {shop.pricing.rate_a4_color}
                            </span>
                          )
                        )}
                      </div>
                      <p className="mt-1 text-xs text-slate-600">
                        {tpl.subtitle}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Template Specific Upload & Editor */}
            {templateType === 'normal' ? (
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <h2 className="text-base font-bold text-slate-900">
                  1. Upload & Edit Document
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Supported: PDF, JPG/JPEG, PNG (up to 25 MB).
                </p>

                <label className="mt-4 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center transition hover:border-blue-500 hover:bg-blue-50/40">
                  <Upload className="h-7 w-7 text-blue-600" />
                  <span className="mt-2 text-sm font-semibold text-slate-800">
                    {docFile ? docFile.name : 'Tap to choose PDF, JPG, or PNG'}
                  </span>
                  <span className="mt-1 text-xs text-slate-500">
                    {inspecting
                      ? 'Inspecting file readability & pages...'
                      : docFile
                        ? `${docPageCount} page(s) • ${(docFile.size / 1024).toFixed(1)} KB`
                        : 'Files are encrypted and auto-deleted after printing'}
                  </span>
                  <input
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                    className="hidden"
                    onChange={(e) =>
                      handleNormalFileChange(e.target.files?.[0] || null)
                    }
                  />
                </label>

                {docFile && docFile.type === 'application/pdf' && (
                  <div className="mt-5 space-y-4">
                    <div className="flex flex-wrap items-end justify-between gap-3">
                      <div className="flex-1">
                        <label className="block text-xs font-semibold text-slate-700">
                          Page Selection (e.g. &quot;all&quot; or &quot;1-3,5&quot;)
                        </label>
                        <input
                          type="text"
                          value={selectedPages}
                          onChange={(e) => setSelectedPages(e.target.value)}
                          placeholder="all"
                          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => setRotations({})}
                        className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Reset Rotations
                      </button>
                    </div>

                    <PdfPreviewCanvas
                      file={docFile}
                      rotations={rotations}
                      pageOrder={pageOrder}
                      selectedPages={selectedPages}
                      colorMode={colorMode}
                      onRotatePage={(pn) =>
                        setRotations((prev) => ({
                          ...prev,
                          [pn]: ((prev[pn] || 0) + 90) % 360,
                        }))
                      }
                      onMovePage={(idx, dir) => {
                        const next = [...pageOrder];
                        const swap = idx + dir;
                        if (swap < 0 || swap >= next.length) return;
                        [next[idx], next[swap]] = [next[swap], next[idx]];
                        setPageOrder(next);
                      }}
                    />
                  </div>
                )}

                {docFile && docImagePreviewUrl && (
                  <div className="mt-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-700">
                        Image Preview &amp; Interactive Crop
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setRotations((prev) => ({
                              ...prev,
                              1: ((prev[1] || 0) + 90) % 360,
                            }))
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <RotateCw className="h-3.5 w-3.5" /> Rotate 90°
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowCropControls((v) => !v)}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                            showCropControls
                              ? 'border-blue-600 bg-blue-50 text-blue-700'
                              : 'border-slate-300 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <Crop className="h-3.5 w-3.5" /> {showCropControls ? 'Hide Crop' : 'Crop Image'}
                        </button>
                      </div>
                    </div>
                    {showCropControls ? (
                      <ImageCropEditor
                        file={docFile}
                        rotate={rotations[1] || 0}
                        crop={imgCrop}
                        grayscale={colorMode === 'bw'}
                        onChange={setImgCrop}
                      />
                    ) : (
                      <div className="flex justify-center rounded-xl border border-slate-200 bg-slate-100 p-4">
                        <img
                          src={docImagePreviewUrl}
                          alt="Uploaded document preview"
                          className="max-h-64 object-contain"
                          style={{
                            transform: `rotate(${rotations[1] || 0}deg)`,
                            filter: colorMode === 'bw' ? 'grayscale(100%)' : 'none',
                          }}
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              /* Dual-side Aadhaar Card / College ID A4 Preset */
              <div className="rounded-xl border border-blue-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      {templateType === 'aadhaar'
                        ? '1. Aadhaar Card Front & Back (Single A4 Sheet)'
                        : templateType === 'pan'
                          ? '1. PAN Card (Single A4 Sheet)'
                          : '1. College / Office ID Card Front & Back (Single A4 Sheet)'}
                    </h2>
                    <p className="mt-1 text-xs text-slate-600">
                      {isSingleSideCard
                        ? 'Arrange your PAN card cleanly near the top of an A4 sheet without stretching.'
                        : 'Arrange both sides cleanly on one A4 sheet without stretching.'}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                    <Lock className="h-3.5 w-3.5" /> Encrypted &amp; Auto-Deleted
                  </span>
                </div>

                {/* Layout Format Switcher (Side-by-Side Top vs Top & Bottom) */}
                {isDualSideCard && (
                <div className="mt-4">
                  <label className="block text-xs font-bold text-slate-700">
                    A4 Sheet Layout Format
                  </label>
                  <div className="mt-2 grid gap-2.5 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setCardLayoutFormat('side_by_side')}
                      className={`flex items-center gap-3 rounded-xl border p-3 text-left transition ${
                        cardLayoutFormat === 'side_by_side'
                          ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600'
                          : 'border-slate-200 bg-white hover:border-blue-300'
                      }`}
                    >
                      <div className="flex h-12 w-10 shrink-0 flex-col justify-start rounded border border-slate-300 bg-white p-1">
                        <div className="grid grid-cols-2 gap-0.5">
                          <span className="h-3 rounded-[2px] bg-blue-600" />
                          <span className="h-3 rounded-[2px] bg-blue-400" />
                        </div>
                      </div>
                      <div>
                        <p className="text-xs font-bold text-slate-900">
                          Side-by-Side (Top of A4)
                        </p>
                        <p className="text-[11px] text-slate-600">
                          [ Front Side ] [ Back Side ] side by side
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setCardLayoutFormat('top_bottom')}
                      className={`flex items-center gap-3 rounded-xl border p-3 text-left transition ${
                        cardLayoutFormat === 'top_bottom'
                          ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600'
                          : 'border-slate-200 bg-white hover:border-blue-300'
                      }`}
                    >
                      <div className="flex h-12 w-10 shrink-0 flex-col justify-center gap-1 rounded border border-slate-300 bg-white p-1">
                        <span className="h-3 w-full rounded-[2px] bg-blue-600" />
                        <span className="h-3 w-full rounded-[2px] bg-blue-400" />
                      </div>
                      <div>
                        <p className="text-xs font-bold text-slate-900">
                          Top &amp; Bottom (Stacked)
                        </p>
                        <p className="text-[11px] text-slate-600">
                          Front on top half, Back on bottom half
                        </p>
                      </div>
                    </button>
                  </div>
                </div>
                )}

                <div
                  className={
                    isDualSideCard
                      ? 'mt-4 grid gap-4 sm:grid-cols-2'
                      : 'mt-4 grid gap-4'
                  }
                >
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                    <label className="block text-xs font-bold text-slate-800">
                      {isSingleSideCard
                        ? 'PAN Card Image (Upload or Camera Scan)'
                        : 'Front Side (Upload or Camera Scan)'}
                    </label>
                    <input
                      type="file"
                      accept="image/jpeg,image/png"
                      capture="environment"
                      onChange={async (e) => {
                        const rawFile = e.target.files?.[0] || null;
                        setAadhaarFrontCrop({ x: 0, y: 0, width: 1, height: 1 });
                        if (!rawFile) {
                          setAadhaarFront(null);
                          return;
                        }
                        setAadhaarFront(
                          await optimizeImageFileForUpload(rawFile, 1500, 0.85),
                        );
                      }}
                      className="mt-2 block w-full text-xs text-slate-600 file:mr-2 file:rounded-lg file:border-0 file:bg-blue-600 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white"
                    />
                    {aadhaarFront && (
                      <div className="mt-3 space-y-2.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="text-emerald-700 font-medium truncate max-w-[140px]">
                            {aadhaarFront.name}
                          </span>
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setAadhaarFrontRotate((r) => (r + 90) % 360)
                              }
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-slate-700"
                            >
                              <RotateCw className="h-3 w-3" /> {aadhaarFrontRotate}°
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowFrontCrop((v) => !v)}
                              className={`inline-flex items-center gap-1 rounded border px-2 py-1 ${
                                showFrontCrop
                                  ? 'border-blue-600 bg-blue-50 text-blue-700'
                                  : 'border-slate-300 bg-white text-slate-700'
                              }`}
                            >
                              <Crop className="h-3 w-3" /> Crop
                            </button>
                          </div>
                        </div>

                        {showFrontCrop && (
                          <ImageCropEditor
                            file={aadhaarFront}
                            rotate={aadhaarFrontRotate}
                            crop={aadhaarFrontCrop}
                            grayscale={colorMode === 'bw'}
                            compact
                            onChange={setAadhaarFrontCrop}
                          />
                        )}

                        <div className="grid grid-cols-2 gap-2">
                          <label className="block">
                            Move Horizontal ({Math.round(aadhaarFrontOffsetX * 100)}%)
                            <input
                              type="range"
                              min={-0.1}
                              max={0.1}
                              step={0.01}
                              value={aadhaarFrontOffsetX}
                              onChange={(e) =>
                                setAadhaarFrontOffsetX(Number(e.target.value))
                              }
                              className="w-full"
                            />
                          </label>
                          <label className="block">
                            Move Vertical ({Math.round(aadhaarFrontOffsetY * 100)}%)
                            <input
                              type="range"
                              min={-0.1}
                              max={0.1}
                              step={0.01}
                              value={aadhaarFrontOffsetY}
                              onChange={(e) =>
                                setAadhaarFrontOffsetY(Number(e.target.value))
                              }
                              className="w-full"
                            />
                          </label>
                        </div>
                      </div>
                    )}
                  </div>

                  {isDualSideCard && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                      <label className="block text-xs font-bold text-slate-800">
                        Back Side (Upload or Camera Scan)
                      </label>
                    <input
                      type="file"
                      accept="image/jpeg,image/png"
                      capture="environment"
                      onChange={async (e) => {
                        const rawFile = e.target.files?.[0] || null;
                        setAadhaarBackCrop({ x: 0, y: 0, width: 1, height: 1 });
                        if (!rawFile) {
                          setAadhaarBack(null);
                          return;
                        }
                        setAadhaarBack(
                          await optimizeImageFileForUpload(rawFile, 1500, 0.85),
                        );
                      }}
                      className="mt-2 block w-full text-xs text-slate-600 file:mr-2 file:rounded-lg file:border-0 file:bg-blue-600 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white"
                    />
                    {aadhaarBack && (
                      <div className="mt-3 space-y-2.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="text-emerald-700 font-medium truncate max-w-[140px]">
                            {aadhaarBack.name}
                          </span>
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setAadhaarBackRotate((r) => (r + 90) % 360)
                              }
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-slate-700"
                            >
                              <RotateCw className="h-3 w-3" /> {aadhaarBackRotate}°
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowBackCrop((v) => !v)}
                              className={`inline-flex items-center gap-1 rounded border px-2 py-1 ${
                                showBackCrop
                                  ? 'border-blue-600 bg-blue-50 text-blue-700'
                                  : 'border-slate-300 bg-white text-slate-700'
                              }`}
                            >
                              <Crop className="h-3 w-3" /> Crop
                            </button>
                          </div>
                        </div>

                        {showBackCrop && (
                          <ImageCropEditor
                            file={aadhaarBack}
                            rotate={aadhaarBackRotate}
                            crop={aadhaarBackCrop}
                            grayscale={colorMode === 'bw'}
                            compact
                            onChange={setAadhaarBackCrop}
                          />
                        )}

                        <div className="grid grid-cols-2 gap-2">
                          <label className="block">
                            Move Horizontal ({Math.round(aadhaarBackOffsetX * 100)}%)
                            <input
                              type="range"
                              min={-0.1}
                              max={0.1}
                              step={0.01}
                              value={aadhaarBackOffsetX}
                              onChange={(e) =>
                                setAadhaarBackOffsetX(Number(e.target.value))
                              }
                              className="w-full"
                            />
                          </label>
                          <label className="block">
                            Move Vertical ({Math.round(aadhaarBackOffsetY * 100)}%)
                            <input
                              type="range"
                              min={-0.1}
                              max={0.1}
                              step={0.01}
                              value={aadhaarBackOffsetY}
                              onChange={(e) =>
                                setAadhaarBackOffsetY(Number(e.target.value))
                              }
                              className="w-full"
                            />
                          </label>
                        </div>
                      </div>
                    )}
                    </div>
                  )}
                </div>

                {templateType === 'aadhaar' && (
                  <label className="mt-4 flex items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm">
                    <input
                      type="checkbox"
                      checked={aadhaarMasked}
                      onChange={(e) => setAadhaarMasked(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                    <span>
                      <strong>Mask Aadhaar Number (Masked Aadhaar Mode)</strong> —
                      covers the first 8 digits directly inside the printed image
                    </span>
                  </label>
                )}

                <div className="mt-4">
                  <p className="text-xs font-semibold text-slate-700">
                    A4 Sheet Live Preview (Instant Exact Print Output)
                  </p>
                  {(
                    isSingleSideCard
                      ? Boolean(aadhaarFront)
                      : Boolean(aadhaarFront && aadhaarBack)
                  ) ? (
                    <CardSheetPreviewCanvas
                      frontFile={aadhaarFront!}
                      backFile={isDualSideCard ? aadhaarBack : null}
                      frontRotate={aadhaarFrontRotate}
                      backRotate={aadhaarBackRotate}
                      frontCrop={aadhaarFrontCrop}
                      backCrop={aadhaarBackCrop}
                      frontOffsetX={aadhaarFrontOffsetX}
                      frontOffsetY={aadhaarFrontOffsetY}
                      backOffsetX={aadhaarBackOffsetX}
                      backOffsetY={aadhaarBackOffsetY}
                      layoutFormat={isSingleSideCard ? 'single_top' : cardLayoutFormat}
                      colorMode={colorMode}
                      aadhaarMasked={templateType === 'aadhaar' && aadhaarMasked}
                    />
                  ) : (
                    <div className="mt-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-500">
                      {isSingleSideCard
                        ? 'Upload your PAN card image to preview your A4 sheet.'
                        : 'Upload both front and back images to preview your A4 sheet.'}
                    </div>
                  )}
                </div>

                <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                  <strong>Privacy Policy:</strong> Card uploads are encrypted with
                  AES-256-GCM, never exposed on public URLs or logs, and deleted
                  immediately after printing (or within 30 minutes fallback).
                </div>
              </div>
            )}

            {/* Print Preferences */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-bold text-slate-900">
                2. Print Preferences
              </h2>

              <div className="mt-4 grid gap-4 sm:grid-cols-2 md:grid-cols-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Copies
                  </label>
                  <div className="mt-1 flex items-center overflow-hidden rounded-lg border border-slate-300 bg-white">
                    <button
                      type="button"
                      aria-label="Decrease copies"
                      onClick={() => setCopiesInput(String(Math.max(1, copies - 1)))}
                      className="px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-100"
                    >
                      −
                    </button>
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      aria-label="Copies"
                      value={copiesInput}
                      onChange={(e) => {
                        const digits = e.target.value.replace(/[^0-9]/g, '');
                        setCopiesInput(digits.slice(0, 3));
                      }}
                      onBlur={() => setCopiesInput(String(copies))}
                      className="w-full min-w-[2.5rem] border-x border-slate-200 py-2 text-center text-sm font-semibold focus:outline-none"
                    />
                    <button
                      type="button"
                      aria-label="Increase copies"
                      onClick={() => setCopiesInput(String(Math.min(500, copies + 1)))}
                      className="px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-100"
                    >
                      +
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Paper Size
                  </label>
                  <select
                    value={isCardTemplate ? 'A4' : paperSize}
                    disabled={isCardTemplate}
                    onChange={(e) => setPaperSize(e.target.value as PaperSize)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                  >
                    <option value="A4">A4</option>
                    <option value="A3">A3</option>
                    <option value="Legal">Legal</option>
                    <option value="Letter">Letter</option>
                    <option value="Photo4x6">Photo 4x6</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Colour Mode
                  </label>
                  <select
                    value={colorMode}
                    onChange={(e) => setColorMode(e.target.value as ColorMode)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="bw">Black &amp; White</option>
                    <option value="color">Colour</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Sides
                  </label>
                  <select
                    value={isCardTemplate ? 'single' : duplex}
                    disabled={isCardTemplate}
                    onChange={(e) => setDuplex(e.target.value as DuplexMode)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                  >
                    <option value="single">Single-sided</option>
                    <option value="double">Double-sided</option>
                  </select>
                </div>
              </div>

              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Your Name / Label (Optional, for counter pickup)
                  </label>
                  <input
                    type="text"
                    value={customerLabel}
                    onChange={(e) => setCustomerLabel(e.target.value)}
                    placeholder="Rajnish ( EE 3rd Yr )"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Note for Shopkeeper (Optional)
                  </label>
                  <input
                    type="text"
                    value={customerNote}
                    onChange={(e) => setCustomerNote(e.target.value)}
                    placeholder="thank you"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Right Col: Transparent Price Breakdown & Payment Selection */}
          <div className="space-y-5">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-bold text-slate-900">
                3. Price Summary
              </h2>
              {priceSummary && (
                <div className="mt-3 space-y-2 text-sm">
                  {priceSummary.lines.map((line) => (
                    <div
                      key={line.itemIndex}
                      className="space-y-1 border-b border-slate-100 pb-2 text-xs text-slate-600"
                    >
                      {line.basePrintCost > 0 && (
                        <div className="flex justify-between font-medium text-slate-800">
                          <span>
                            {line.effectivePages} pg × {line.copies} copy (
                            {line.paperSize}{' '}
                            {line.colorMode === 'color' ? 'Colour' : 'B&W'})
                          </span>
                          <span>₹{line.basePrintCost.toFixed(2)}</span>
                        </div>
                      )}
                      {line.templateSurcharge > 0 && (
                        <div className="flex justify-between font-medium text-slate-800">
                          <span>
                            {line.templateType === 'aadhaar'
                              ? 'Aadhaar A4'
                              : line.templateType === 'pan'
                                ? 'PAN Card A4'
                                : line.templateType === 'id_card'
                                  ? 'ID Card A4'
                                  : `Template (${line.templateType})`}{' '}
                            × {line.copies} copy
                          </span>
                          <span>₹{line.templateSurcharge.toFixed(2)}</span>
                        </div>
                      )}
                      {line.duplexDiscount > 0 && (
                        <div className="flex justify-between text-emerald-700">
                          <span>Double-sided discount</span>
                          <span>-₹{line.duplexDiscount.toFixed(2)}</span>
                        </div>
                      )}
                      {line.bulkDiscount > 0 && (
                        <div className="flex justify-between text-emerald-700">
                          <span>Bulk discount</span>
                          <span>-₹{line.bulkDiscount.toFixed(2)}</span>
                        </div>
                      )}
                    </div>
                  ))}

                  <div className="flex justify-between text-xs text-slate-600">
                    <span>PrinttHub Platform Fee</span>
                    <span className="font-semibold text-emerald-700">₹0.00</span>
                  </div>
                  <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-bold text-slate-900">
                    <span>Total Payable</span>
                    <span>₹{priceSummary.totalAmount.toFixed(2)}</span>
                  </div>
                </div>
              )}

              <div className="mt-5 border-t border-slate-200 pt-4">
                <h3 className="text-sm font-bold text-slate-900">
                  4. Payment Method
                </h3>
                <div className="mt-2.5 grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    disabled={!shop.gateway?.available}
                    onClick={() =>
                      setPaymentMethod(
                        shop.gateway?.provider === 'cashfree' ||
                          shop.gateway?.provider === 'phonepe' ||
                          shop.gateway?.provider === 'paytm' ||
                          shop.gateway?.provider === 'razorpay'
                          ? shop.gateway.provider
                          : 'cashfree',
                      )
                    }
                    className={`flex flex-col items-center gap-1 rounded-xl border p-2.5 text-center text-xs font-semibold transition ${
                      paymentMethod === 'razorpay' ||
                      paymentMethod === 'cashfree' ||
                      paymentMethod === 'phonepe' ||
                      paymentMethod === 'paytm'
                        ? 'border-blue-600 bg-blue-50 text-blue-800 ring-1 ring-blue-600'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40'
                    }`}
                  >
                    <CreditCard className="h-5 w-5" />
                    <span>Pay Online</span>
                    <span className="text-[10px] font-normal text-slate-500">
                      {shop.gateway?.mode === 'simulator'
                        ? `${getGatewayLabel(shop.gateway?.provider)} Sim`
                        : shop.gateway?.available
                          ? shop.gateway?.mode === 'live'
                            ? shop.gateway?.provider === 'phonepe'
                              ? 'PhonePe / GPay / UPI'
                              : shop.gateway?.provider === 'paytm'
                                ? 'Paytm / GPay / UPI'
                                : shop.gateway?.provider === 'cashfree'
                                  ? 'Cashfree UPI/Card'
                                  : 'UPI / Card'
                            : `${getGatewayLabel(shop.gateway?.provider)} (Test)`
                          : 'Off'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={!shop.hasUpiQr && !shop.upiId}
                    onClick={() => setPaymentMethod('upi')}
                    className={`flex flex-col items-center gap-1 rounded-xl border p-2.5 text-center text-xs font-semibold transition ${
                      paymentMethod === 'upi'
                        ? 'border-blue-600 bg-blue-50 text-blue-800 ring-1 ring-blue-600'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40'
                    }`}
                  >
                    <QrCode className="h-5 w-5" />
                    <span>Shop UPI QR</span>
                    <span className="text-[10px] font-normal text-slate-500">
                      Scan QR
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('cash')}
                    className={`flex flex-col items-center gap-1 rounded-xl border p-2.5 text-center text-xs font-semibold transition ${
                      paymentMethod === 'cash'
                        ? 'border-blue-600 bg-blue-50 text-blue-800 ring-1 ring-blue-600'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Banknote className="h-5 w-5" />
                    <span>Pay Cash</span>
                    <span className="text-[10px] font-normal text-slate-500">
                      Counter
                    </span>
                  </button>
                </div>

                {paymentMethod === 'razorpay' ||
                paymentMethod === 'cashfree' ||
                paymentMethod === 'phonepe' ||
                paymentMethod === 'paytm' ? (
                  <p className="mt-2.5 rounded-lg bg-blue-50 p-2.5 text-xs text-blue-900">
                    {shop.gateway?.source === 'shop'
                      ? `Direct merchant checkout via ${getGatewayLabel(shop.gateway?.provider)} (GPay, PhonePe, Paytm, UPI, Cards) for `
                      : `Collected securely by PrinttHub Gateway (${getGatewayLabel(shop.gateway?.provider)} — UPI, GPay, PhonePe, Paytm, Cards) for `}
                    <strong>₹{priceSummary?.totalAmount.toFixed(2)}</strong>
                    {shop.gateway?.source === 'shop'
                      ? ' — auto-verified & auto-refunded if rejected.'
                      : ' — auto-verified immediately & settled to this shop within 24 hours (auto-refunded if rejected).'}
                  </p>
                ) : paymentMethod === 'upi' ? (
                  <div className="mt-3 rounded-xl border border-blue-200 bg-blue-50/70 p-3.5 text-xs text-blue-950">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-blue-900">
                        Scan Shop UPI QR or Pay Manually
                      </span>
                      <span className="rounded-full bg-blue-600 px-2.5 py-0.5 text-xs font-extrabold text-white">
                        ₹{priceSummary ? priceSummary.totalAmount.toFixed(2) : '0.00'}
                      </span>
                    </div>

                    {shop.upiQrUrl && (
                      <div className="mt-3 flex flex-col items-center gap-2.5 rounded-xl border border-blue-100 bg-white p-3">
                        <img
                          src={
                            resolveApiAssetUrl(
                              shop.upiId && (!shop.hasStaticUpiQr || useAmountLockedQr) && priceSummary
                                ? `${shop.upiQrUrl}?exact=1&amount=${priceSummary.totalAmount.toFixed(2)}`
                                : shop.upiQrUrl,
                            ) || undefined
                          }
                          alt={`${shop.name} UPI QR`}
                          className="h-44 w-44 rounded-lg border border-slate-200 bg-white p-1.5 object-contain"
                        />
                        {shop.upiId && (
                          <p className="text-[11px] font-medium text-slate-700">
                            UPI ID: <strong className="select-all text-slate-900">{shop.upiId}</strong>
                          </p>
                        )}
                        {shop.upiId && shop.hasStaticUpiQr && (
                          <button
                            type="button"
                            onClick={() => setUseAmountLockedQr((v) => !v)}
                            className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100"
                          >
                            {useAmountLockedQr
                              ? 'Show Shop Uploaded QR'
                              : `Use Exact ₹${priceSummary?.totalAmount.toFixed(2) || '0.00'} QR`}
                          </button>
                        )}
                      </div>
                    )}

                    {(shop.upiId || shop.upiQrUrl) && priceSummary && priceSummary.totalAmount > 0 && (
                      <div className="mt-3">
                        <UpiAppButtons
                          upiId={shop.upiId}
                          shopName={shop.name}
                          amount={priceSummary.totalAmount}
                          qrUrl={resolveApiAssetUrl(shop.upiQrUrl)}
                        />
                      </div>
                    )}

                    <p className="mt-2.5 text-[11px] text-blue-900">
                      Pay <strong>₹{priceSummary?.totalAmount.toFixed(2)}</strong> using the Shop UPI QR or UPI ID, then submit your order and click <strong>I Have Paid</strong> so the shopkeeper verifies payment and queues your print.
                    </p>
                  </div>
                ) : (
                  <p className="mt-2.5 rounded-lg bg-slate-100 p-2.5 text-xs text-slate-700">
                    Shop cash rule:{' '}
                    <strong>
                      {shop.cashPolicy === 'before_printing'
                        ? 'Pay cash at counter before printing starts'
                        : 'Pay cash when collecting your prints'}
                    </strong>
                    .
                  </p>
                )}
              </div>

              {submitError && (
                <div className="mt-4 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{submitError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || inspecting}
                className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-50"
              >
                <Printer className="h-4 w-4" />
                {submitting ? 'Encrypting & Submitting...' : 'Submit Print Order'}
              </button>

              <p className="mt-3 text-center text-[11px] text-slate-500">
                Pickup in person at {shop.name}. No home delivery.
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-600">
              <div className="flex items-center gap-2 font-semibold text-slate-800">
                <QrCode className="h-4 w-4 text-blue-600" />
                Shop Printer &amp; Agent Status
              </div>
              <p className="mt-1">
                {shop.agentOnline
                  ? 'Windows Local Agent is online and connected.'
                  : 'Shopkeeper receives orders on desktop dashboard (manual print mode available).'}
              </p>
              <p className="mt-1 text-slate-500">
                {shop.printers.length} printer(s) configured at this shop.
              </p>
            </div>
          </div>
        </form>
      </main>
    </div>
  );
}
