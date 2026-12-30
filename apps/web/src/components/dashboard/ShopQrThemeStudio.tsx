'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Palette,
  Printer,
  QrCode,
  Sparkles,
} from 'lucide-react';
import { ShopPricingConfig } from '@printhub/shared';

export type QrThemeId =
  | 'royal_blue'
  | 'midnight_gold'
  | 'emerald_campus'
  | 'shop_brand'
  | 'minimal_bw';

interface QrThemeSpec {
  id: QrThemeId;
  name: string;
  tagline: string;
  bgTop: string;
  bgBottom: string;
  cardBg: string;
  accent: string;
  accentText: string;
  titleColor: string;
  mutedColor: string;
  qrColor: string;
  swatch: string;
  isLight?: boolean;
}

function normalizeHex(hex: string | undefined, fallback = '#2563EB'): string {
  if (!hex) return fallback;
  const clean = hex.trim();
  return /^#[0-9a-fA-F]{6}$/.test(clean) ? clean : fallback;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = normalizeHex(hex).slice(1);
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function darkenHex(hex: string, factor = 0.45): string {
  const { r, g, b } = hexToRgb(hex);
  const toHex = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r * factor)}${toHex(g * factor)}${toHex(b * factor)}`;
}

function buildThemes(brandColor?: string): QrThemeSpec[] {
  const safeBrand = normalizeHex(brandColor, '#2563EB');
  return [
    {
      id: 'royal_blue',
      name: 'PrinttHub Classic',
      tagline: 'Signature blue counter standee',
      bgTop: '#1E3A8A',
      bgBottom: '#2563EB',
      cardBg: '#FFFFFF',
      accent: '#2563EB',
      accentText: '#FFFFFF',
      titleColor: '#FFFFFF',
      mutedColor: '#DBEAFE',
      qrColor: '#1E3A8A',
      swatch: 'linear-gradient(135deg, #1E3A8A, #2563EB)',
    },
    {
      id: 'midnight_gold',
      name: 'Midnight Gold',
      tagline: 'Luxury dark glass-counter stand',
      bgTop: '#0F172A',
      bgBottom: '#1E293B',
      cardBg: '#FFFFFF',
      accent: '#F59E0B',
      accentText: '#0F172A',
      titleColor: '#F8FAFC',
      mutedColor: '#CBD5E1',
      qrColor: '#0F172A',
      swatch: 'linear-gradient(135deg, #0F172A, #F59E0B)',
    },
    {
      id: 'emerald_campus',
      name: 'Campus Express',
      tagline: 'Vibrant college copy center look',
      bgTop: '#064E3B',
      bgBottom: '#0D9488',
      cardBg: '#FFFFFF',
      accent: '#10B981',
      accentText: '#FFFFFF',
      titleColor: '#FFFFFF',
      mutedColor: '#D1FAE5',
      qrColor: '#064E3B',
      swatch: 'linear-gradient(135deg, #064E3B, #0D9488)',
    },
    {
      id: 'shop_brand',
      name: 'My Shop Color',
      tagline: 'Matches your custom brand accent',
      bgTop: darkenHex(safeBrand, 0.55),
      bgBottom: safeBrand,
      cardBg: '#FFFFFF',
      accent: safeBrand,
      accentText: '#FFFFFF',
      titleColor: '#FFFFFF',
      mutedColor: '#F1F5F9',
      qrColor: darkenHex(safeBrand, 0.4),
      swatch: `linear-gradient(135deg, ${darkenHex(safeBrand, 0.55)}, ${safeBrand})`,
    },
    {
      id: 'minimal_bw',
      name: 'Ink-Saver A4',
      tagline: 'Crisp white poster for cheap prints',
      bgTop: '#FFFFFF',
      bgBottom: '#F8FAFC',
      cardBg: '#FFFFFF',
      accent: '#0F172A',
      accentText: '#FFFFFF',
      titleColor: '#0F172A',
      mutedColor: '#475569',
      qrColor: '#0F172A',
      swatch: 'linear-gradient(135deg, #FFFFFF, #CBD5E1)',
      isLight: true,
    },
  ];
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wrapCenteredText(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  startY: number,
  maxWidth: number,
  lineHeight: number,
  maxLines = 2,
): number {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return startY;
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
      if (lines.length >= maxLines - 1) {
        const remaining = words.slice(i).join(' ');
        current = remaining;
        break;
      }
    }
  }
  lines.push(current);
  lines.slice(0, maxLines).forEach((line, idx) => {
    ctx.fillText(line, cx, startY + idx * lineHeight, maxWidth);
  });
  return startY + Math.min(lines.length, maxLines) * lineHeight;
}

function tintQrImageToCanvas(
  qrImg: HTMLImageElement,
  size: number,
  darkHex: string,
): HTMLCanvasElement {
  const off = document.createElement('canvas');
  off.width = size;
  off.height = size;
  const octx = off.getContext('2d');
  if (!octx) return off;

  octx.imageSmoothingEnabled = false;
  octx.fillStyle = '#FFFFFF';
  octx.fillRect(0, 0, size, size);
  octx.drawImage(qrImg, 0, 0, size, size);

  const imgData = octx.getImageData(0, 0, size, size);
  const { r: dr, g: dg, b: db } = hexToRgb(darkHex);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const lum = (d[i] + d[i + 1] + d[i + 2]) / 3;
    if (lum < 140) {
      d[i] = dr;
      d[i + 1] = dg;
      d[i + 2] = db;
      d[i + 3] = 255;
    } else {
      d[i] = 255;
      d[i + 1] = 255;
      d[i + 2] = 255;
      d[i + 3] = 255;
    }
  }
  octx.putImageData(imgData, 0, 0);
  return off;
}

export function ShopQrThemeStudio({
  shop,
  pricing,
  brandColorOverride,
}: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  shop: any;
  pricing?: ShopPricingConfig | null;
  brandColorOverride?: string;
}) {
  const storageKey = `printhub_qr_theme_${shop.slug || 'shop'}`;
  const [themeId, setThemeId] = useState<QrThemeId>('royal_blue');
  const [headline, setHeadline] = useState('SCAN & PRINT IN SECONDS');
  const [subtitle, setSubtitle] = useState(
    'PDF • Photos • Aadhaar / ID Card • Instant Pricing',
  );
  const [showRates, setShowRates] = useState(true);
  const [showPayments, setShowPayments] = useState(true);
  const [showContact, setShowContact] = useState(true);
  const [copied, setCopied] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [posterUrl, setPosterUrl] = useState<string>('');

  const activeBrandColor = brandColorOverride || shop.brand_color || '#2563EB';
  const themes = useMemo(() => buildThemes(activeBrandColor), [activeBrandColor]);
  const selectedTheme = useMemo(
    () => themes.find((t) => t.id === themeId) || themes[0],
    [themes, themeId],
  );

  // Restore saved studio preferences per shop
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<{
        themeId: QrThemeId;
        headline: string;
        subtitle: string;
        showRates: boolean;
        showPayments: boolean;
        showContact: boolean;
      }>;
      if (parsed.themeId) setThemeId(parsed.themeId);
      if (typeof parsed.headline === 'string') setHeadline(parsed.headline);
      if (typeof parsed.subtitle === 'string') setSubtitle(parsed.subtitle);
      if (typeof parsed.showRates === 'boolean') setShowRates(parsed.showRates);
      if (typeof parsed.showPayments === 'boolean')
        setShowPayments(parsed.showPayments);
      if (typeof parsed.showContact === 'boolean')
        setShowContact(parsed.showContact);
    } catch {
      // ignore invalid storage
    }
  }, [storageKey]);

  useEffect(() => {
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({
          themeId,
          headline,
          subtitle,
          showRates,
          showPayments,
          showContact,
        }),
      );
    } catch {
      // ignore storage failure
    }
  }, [storageKey, themeId, headline, subtitle, showRates, showPayments, showContact]);

  // Render high-res 1200x1680 poster onto hidden canvas & keep preview updated
  useEffect(() => {
    if (!shop.qrDataUrl) return;
    let cancelled = false;

    const qrImg = new Image();
    qrImg.onload = () => {
      if (cancelled) return;
      const canvas = canvasRef.current || document.createElement('canvas');
      canvasRef.current = canvas;
      const W = 1200;
      const H = 1680;
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Background gradient
      const grad = ctx.createLinearGradient(0, 0, W, H);
      grad.addColorStop(0, selectedTheme.bgTop);
      grad.addColorStop(1, selectedTheme.bgBottom);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);

      if (selectedTheme.isLight) {
        ctx.strokeStyle = '#CBD5E1';
        ctx.lineWidth = 10;
        drawRoundedRect(ctx, 28, 28, W - 56, H - 56, 36);
        ctx.stroke();
      } else {
        // Subtle decorative backdrop circles
        ctx.save();
        ctx.globalAlpha = 0.08;
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(W - 80, 120, 260, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(100, H - 140, 220, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Top PrintHub pill badge
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = selectedTheme.isLight
        ? '#0F172A'
        : 'rgba(255,255,255,0.16)';
      drawRoundedRect(ctx, W / 2 - 190, 74, 380, 58, 29);
      ctx.fill();
      ctx.fillStyle = selectedTheme.isLight ? '#FFFFFF' : selectedTheme.titleColor;
      ctx.font = '700 26px system-ui, -apple-system, sans-serif';
      ctx.fillText('PRINTTHUB  SELF-SERVICE', W / 2, 104);

      // Shop Name
      ctx.fillStyle = selectedTheme.titleColor;
      ctx.font = '800 56px system-ui, -apple-system, sans-serif';
      const afterNameY = wrapCenteredText(
        ctx,
        String(shop.name || 'PrinttHub Shop'),
        W / 2,
        196,
        W - 140,
        66,
        2,
      );

      // Address / Phone
      if (showContact && (shop.address || shop.contact_phone)) {
        ctx.fillStyle = selectedTheme.mutedColor;
        ctx.font = '500 26px system-ui, -apple-system, sans-serif';
        const line = [shop.address, shop.contact_phone]
          .filter(Boolean)
          .join('  •  ');
        wrapCenteredText(ctx, line, W / 2, afterNameY + 12, W - 160, 34, 1);
      }

      // Central White QR Card
      const cardX = 130;
      const cardY = 330;
      const cardW = W - 260;
      const cardH = 920;

      ctx.save();
      ctx.shadowColor = selectedTheme.isLight
        ? 'rgba(15,23,42,0.08)'
        : 'rgba(0,0,0,0.28)';
      ctx.shadowBlur = 36;
      ctx.shadowOffsetY = 16;
      ctx.fillStyle = selectedTheme.cardBg;
      drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 42);
      ctx.fill();
      ctx.restore();

      if (selectedTheme.isLight) {
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 4;
        drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 42);
        ctx.stroke();
      }

      // Headline Pill inside Card
      const pillW = cardW - 160;
      ctx.fillStyle = selectedTheme.accent;
      drawRoundedRect(ctx, W / 2 - pillW / 2, cardY + 46, pillW, 68, 34);
      ctx.fill();
      ctx.fillStyle = selectedTheme.accentText;
      ctx.font = '800 32px system-ui, -apple-system, sans-serif';
      ctx.fillText(
        (headline || 'SCAN & PRINT IN SECONDS').toUpperCase(),
        W / 2,
        cardY + 81,
        pillW - 40,
      );

      // Tinted QR Code in the middle
      const qrSize = 590;
      const qrX = W / 2 - qrSize / 2;
      const qrY = cardY + 148;
      const tintedQr = tintQrImageToCanvas(qrImg, qrSize, selectedTheme.qrColor);

      // Decorative corner frame around QR
      ctx.strokeStyle = selectedTheme.accent;
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      const pad = 18;
      const arm = 54;
      const L = qrX - pad;
      const T = qrY - pad;
      const R = qrX + qrSize + pad;
      const B = qrY + qrSize + pad;
      ctx.beginPath();
      // Top-left
      ctx.moveTo(L, T + arm);
      ctx.lineTo(L, T);
      ctx.lineTo(L + arm, T);
      // Top-right
      ctx.moveTo(R - arm, T);
      ctx.lineTo(R, T);
      ctx.lineTo(R, T + arm);
      // Bottom-left
      ctx.moveTo(L, B - arm);
      ctx.lineTo(L, B);
      ctx.lineTo(L + arm, B);
      // Bottom-right
      ctx.moveTo(R - arm, B);
      ctx.lineTo(R, B);
      ctx.lineTo(R, B - arm);
      ctx.stroke();

      ctx.drawImage(tintedQr, qrX, qrY, qrSize, qrSize);

      // Subtitle below QR inside card
      ctx.fillStyle = '#0F172A';
      ctx.font = '700 28px system-ui, -apple-system, sans-serif';
      wrapCenteredText(
        ctx,
        subtitle || 'PDF • Photos • Aadhaar / ID Card • Instant Pricing',
        W / 2,
        qrY + qrSize + 58,
        cardW - 80,
        36,
        2,
      );

      // 3-Step Strip below card
      ctx.fillStyle = selectedTheme.isLight
        ? '#E2E8F0'
        : 'rgba(255,255,255,0.14)';
      drawRoundedRect(ctx, 130, 1290, W - 260, 112, 24);
      ctx.fill();
      ctx.fillStyle = selectedTheme.titleColor;
      ctx.font = '700 26px system-ui, -apple-system, sans-serif';
      ctx.fillText(
        '1. Scan QR    →    2. Upload & Pay    →    3. Collect Print',
        W / 2,
        1347,
      );

      // Optional Rates & Payment Info
      let footerInfoY = 1456;
      if (showRates) {
        const bw = pricing?.rate_a4_bw ?? Number(shop.rate_a4_bw || 2);
        const col = pricing?.rate_a4_color ?? Number(shop.rate_a4_color || 10);
        ctx.fillStyle = selectedTheme.titleColor;
        ctx.font = '700 30px system-ui, -apple-system, sans-serif';
        ctx.fillText(
          `A4 B&W: ₹${Number(bw).toFixed(0)}/pg   •   A4 Colour: ₹${Number(col).toFixed(0)}/pg`,
          W / 2,
          footerInfoY,
        );
        footerInfoY += 54;
      }

      if (showPayments) {
        ctx.fillStyle = selectedTheme.mutedColor;
        ctx.font = '600 26px system-ui, -apple-system, sans-serif';
        ctx.fillText(
          'Accepted: UPI QR  •  Cashfree Online (UPI/Card)  •  Cash at Counter',
          W / 2,
          footerInfoY,
        );
        footerInfoY += 50;
      }

      // Bottom URL line
      ctx.fillStyle = selectedTheme.mutedColor;
      ctx.font = '500 22px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(
        String(shop.shopUrl || '').replace(/^https?:\/\//, ''),
        W / 2,
        H - 72,
        W - 140,
      );

      setPosterUrl(canvas.toDataURL('image/png'));
    };
    qrImg.src = shop.qrDataUrl;

    return () => {
      cancelled = true;
    };
  }, [
    shop.qrDataUrl,
    shop.name,
    shop.address,
    shop.contact_phone,
    shop.rate_a4_bw,
    shop.rate_a4_color,
    shop.shopUrl,
    pricing?.rate_a4_bw,
    pricing?.rate_a4_color,
    selectedTheme,
    headline,
    subtitle,
    showRates,
    showPayments,
    showContact,
  ]);

  function handlePrintPoster() {
    if (!posterUrl) return;
    const win = window.open('', '_blank', 'width=900,height=1100');
    if (!win) return;
    win.document.write(`
      <!doctype html>
      <html>
        <head>
          <title>${shop.name} — PrinttHub QR Poster</title>
          <style>
            @page { size: A4 portrait; margin: 12mm; }
            body { margin: 0; display: flex; align-items: center; justify-content: center; min-height: 100vh; background: #fff; }
            img { max-width: 100%; max-height: 95vh; border-radius: 14px; }
          </style>
        </head>
        <body>
          <img src="${posterUrl}" alt="Shop QR Poster" onload="setTimeout(() => window.print(), 150)" />
        </body>
      </html>
    `);
    win.document.close();
  }

  async function handleCopyUrl() {
    if (!shop.shopUrl) return;
    try {
      await navigator.clipboard.writeText(shop.shopUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Left: Theme Controls */}
      <div className="space-y-5 rounded-xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-7">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Sparkles className="h-4 w-4 text-blue-600" />
              Unique Shop QR Theme Studio
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Customize your branded QR standee poster for your counter desk or shop wall.
            </p>
          </div>
          <span className="rounded-full bg-blue-50 px-2.5 py-1 text-[11px] font-bold text-blue-700">
            Unique URL: /shop/{shop.slug}
          </span>
        </div>

        {/* Theme Swatches */}
        <div>
          <label className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-600">
            <Palette className="h-3.5 w-3.5" /> Choose QR Poster Theme
          </label>
          <div className="mt-2.5 grid gap-2.5 sm:grid-cols-3">
            {themes.map((t) => {
              const active = t.id === themeId;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setThemeId(t.id)}
                  className={`flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition ${
                    active
                      ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <span
                    className="h-8 w-8 shrink-0 rounded-lg border border-slate-200 shadow-inner"
                    style={{ background: t.swatch }}
                  />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-slate-900">
                      {t.name}
                    </p>
                    <p className="truncate text-[10px] text-slate-500">
                      {t.tagline}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Editable Text */}
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Poster Headline Banner
            </label>
            <input
              type="text"
              maxLength={36}
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
              placeholder="SCAN & PRINT IN SECONDS"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Services Subtitle
            </label>
            <input
              type="text"
              maxLength={70}
              value={subtitle}
              onChange={(e) => setSubtitle(e.target.value)}
              placeholder="PDF • Photos • Aadhaar / ID Card • Instant Pricing"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
        </div>

        {/* Poster Details Toggles */}
        <div className="flex flex-wrap gap-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs font-medium text-slate-700">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={showRates}
              onChange={(e) => setShowRates(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-blue-600"
            />
            Show A4 B&amp;W / Colour Rates
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={showPayments}
              onChange={(e) => setShowPayments(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-blue-600"
            />
            Show Payment Methods
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={showContact}
              onChange={(e) => setShowContact(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-blue-600"
            />
            Show Address &amp; Phone
          </label>
        </div>

        {/* Direct Shop Link + Export Buttons */}
        <div className="space-y-3 border-t border-slate-200 pt-4">
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
            <QrCode className="h-4 w-4 shrink-0 text-blue-600" />
            <a
              href={shop.shopUrl}
              target="_blank"
              rel="noreferrer"
              className="min-w-0 flex-1 truncate font-mono font-semibold text-blue-700 hover:underline"
            >
              {shop.shopUrl}
            </a>
            <button
              type="button"
              onClick={handleCopyUrl}
              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
            >
              {copied ? (
                <>
                  <Check className="h-3 w-3 text-emerald-600" /> Copied
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" /> Copy Link
                </>
              )}
            </button>
          </div>

          <div className="flex flex-wrap gap-2.5">
            {posterUrl && (
              <a
                href={posterUrl}
                download={`${shop.slug}-qr-${themeId}.png`}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-blue-700"
              >
                <Download className="h-4 w-4" /> Download Themed Poster (HD PNG)
              </a>
            )}
            <button
              type="button"
              disabled={!posterUrl}
              onClick={handlePrintPoster}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              <Printer className="h-4 w-4" /> Print Poster / Save PDF
            </button>
            {shop.qrDataUrl && (
              <a
                href={shop.qrDataUrl}
                download={`${shop.slug}-qr-plain.png`}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Plain QR Only
              </a>
            )}
          </div>
        </div>
      </div>

      {/* Right: Live Branded Standee Preview */}
      <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-100/80 p-5 lg:col-span-5">
        <span className="mb-3 text-[11px] font-bold uppercase tracking-wider text-slate-500">
          Live Counter Standee Preview ({selectedTheme.name})
        </span>
        {posterUrl ? (
          <img
            src={posterUrl}
            alt={`${shop.name} ${selectedTheme.name} QR Poster`}
            className="w-full max-w-[330px] rounded-2xl shadow-xl ring-1 ring-slate-900/10"
          />
        ) : (
          <div className="flex h-[440px] w-[310px] items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white text-xs text-slate-400">
            Generating themed QR poster...
          </div>
        )}
      </div>
    </div>
  );
}
