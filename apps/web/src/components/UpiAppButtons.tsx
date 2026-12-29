'use client';

import React, { useState } from 'react';
import { Check, Copy, Download, Smartphone } from 'lucide-react';

function cleanUpiText(input: string, maxLen: number): string {
  return input
    .replace(/[^a-zA-Z0-9 ._-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function buildUpiAppLinks(params: {
  upiId: string;
  shopName: string;
  amount: number;
  note?: string;
}) {
  const cleanId = params.upiId.trim();
  const pa = encodeURIComponent(cleanId);
  const pn = encodeURIComponent(cleanUpiText(params.shopName, 50) || 'PrintHub Shop');
  const parts = [`pa=${pa}`, `pn=${pn}`, 'cu=INR'];

  if (Number.isFinite(params.amount) && params.amount > 0) {
    parts.push(`am=${params.amount.toFixed(2)}`);
  }
  const cleanNote = params.note ? cleanUpiText(params.note, 40) : '';
  if (cleanNote) {
    parts.push(`tn=${encodeURIComponent(cleanNote)}`);
    parts.push(`tr=${encodeURIComponent(cleanNote)}`);
  }
  parts.push('mc=5999');
  parts.push('mode=02');

  const qs = parts.join('&');
  return {
    gpay: `tez://upi/pay?${qs}`,
    phonepe: `phonepe://pay?${qs}`,
    paytm: `paytmmp://pay?${qs}`,
    generic: `upi://pay?${qs}`,
  };
}

export function UpiAppButtons({
  upiId,
  shopName,
  amount,
  note,
  qrUrl,
}: {
  upiId: string;
  shopName: string;
  amount: number;
  note?: string;
  qrUrl?: string | null;
}) {
  const [copiedId, setCopiedId] = useState(false);
  const [copiedAmt, setCopiedAmt] = useState(false);
  const [savingQr, setSavingQr] = useState(false);
  const [savedQr, setSavedQr] = useState(false);
  const [launchedApp, setLaunchedApp] = useState<string | null>(null);

  if (!upiId.trim() || !(amount > 0)) {
    return null;
  }

  const links = buildUpiAppLinks({ upiId, shopName, amount, note });
  const amountText = amount.toFixed(2);
  const amountLabel = `₹${amountText}`;

  async function copyText(val: string, kind: 'id' | 'amt') {
    try {
      await navigator.clipboard.writeText(val);
      if (kind === 'id') {
        setCopiedId(true);
        setTimeout(() => setCopiedId(false), 2500);
      } else {
        setCopiedAmt(true);
        setTimeout(() => setCopiedAmt(false), 2500);
      }
    } catch {
      // ignore clipboard errors on restricted contexts
    }
  }

  function handleAppClick(appName: string) {
    setLaunchedApp(appName);
    void copyText(upiId.trim(), 'id');
  }

  async function handleSaveQr() {
    if (!qrUrl) return;
    setSavingQr(true);
    const downloadUrl = `${qrUrl}${qrUrl.includes('?') ? '&' : '?'}download=1`;
    try {
      const res = await fetch(downloadUrl, { mode: 'cors' });
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = `${cleanUpiText(shopName, 24).replace(/\s+/g, '-').toLowerCase() || 'shop'}-upi-qr.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
      setSavedQr(true);
      setTimeout(() => setSavedQr(false), 3000);
    } catch {
      window.open(downloadUrl, '_blank', 'noopener,noreferrer');
    } finally {
      setSavingQr(false);
    }
  }

  return (
    <div className="space-y-2.5">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
        <Smartphone className="h-3.5 w-3.5 text-blue-600" />
        Pay {amountLabel} via App or Manual UPI
      </p>

      <div className="grid grid-cols-2 gap-2">
        <a
          href={links.gpay}
          onClick={() => handleAppClick('Google Pay')}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 shadow-sm hover:border-blue-400 hover:bg-blue-50"
        >
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-blue-600" />
          Google Pay
        </a>
        <a
          href={links.phonepe}
          onClick={() => handleAppClick('PhonePe')}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#5F259F] px-3 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#4c1d80]"
        >
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-white" />
          PhonePe
        </a>
        <a
          href={links.paytm}
          onClick={() => handleAppClick('Paytm')}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#00BAF2] px-3 py-2 text-xs font-bold text-slate-950 shadow-sm hover:bg-[#00a2d4]"
        >
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#002970]" />
          Paytm
        </a>
        <a
          href={links.generic}
          onClick={() => handleAppClick('UPI App')}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-700"
        >
          Any UPI App
        </a>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <button
          type="button"
          onClick={() => copyText(upiId.trim(), 'id')}
          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
        >
          {copiedId ? (
            <Check className="h-3 w-3 text-emerald-600" />
          ) : (
            <Copy className="h-3 w-3" />
          )}
          {copiedId ? 'UPI ID Copied' : `Copy UPI ID (${upiId.trim()})`}
        </button>

        <button
          type="button"
          onClick={() => copyText(amountText, 'amt')}
          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
        >
          {copiedAmt ? (
            <Check className="h-3 w-3 text-emerald-600" />
          ) : (
            <Copy className="h-3 w-3" />
          )}
          {copiedAmt ? 'Amount Copied' : `Copy ${amountLabel}`}
        </button>

        {qrUrl && (
          <button
            type="button"
            disabled={savingQr}
            onClick={handleSaveQr}
            className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-60"
          >
            {savedQr ? (
              <Check className="h-3 w-3 text-emerald-600" />
            ) : (
              <Download className="h-3 w-3" />
            )}
            {savingQr
              ? 'Saving QR...'
              : savedQr
                ? 'QR Saved to Downloads'
                : 'Save QR to Gallery'}
          </button>
        )}
      </div>

      {launchedApp ? (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-2 text-[11px] text-blue-950">
          <strong>{launchedApp} opened</strong> &amp; UPI ID copied (<code>{upiId.trim()}</code>). If {launchedApp} shows <em>&ldquo;Payment Failed&rdquo;</em> due to NPCI browser-intent blocking, tap <strong>Save QR to Gallery</strong> above and scan it from your Gallery inside {launchedApp}, or pay the copied UPI ID manually for <strong>{amountLabel}</strong>.
        </div>
      ) : (
        <p className="rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-1.5 text-[11px] text-amber-900">
          Tip: If a mobile browser deep-link shows <em>Payment Failed</em> (NPCI unsigned link rule), tap <strong>Save QR to Gallery</strong> → scan from Gallery inside Paytm/GPay/PhonePe, or <strong>Copy UPI ID</strong> and pay <strong>{amountLabel}</strong> directly.
        </p>
      )}
    </div>
  );
}
