'use client';

import React, { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';

function cleanSlugName(input: string): string {
  return (
    input
      .replace(/[^a-zA-Z0-9 ._-]/g, ' ')
      .replace(/\s+/g, '-')
      .trim()
      .toLowerCase()
      .slice(0, 24) || 'shop'
  );
}

export function UpiAppButtons({
  upiId,
  shopName,
  amount,
  qrUrl,
}: {
  upiId?: string | null;
  shopName: string;
  amount: number;
  note?: string;
  qrUrl?: string | null;
}) {
  const [copiedId, setCopiedId] = useState(false);
  const [copiedAmt, setCopiedAmt] = useState(false);
  const [savingQr, setSavingQr] = useState(false);
  const [savedQr, setSavedQr] = useState(false);

  const cleanId = upiId?.trim() || '';
  if ((!cleanId && !qrUrl) || !(amount > 0)) {
    return null;
  }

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
      a.download = `${cleanSlugName(shopName)}-upi-qr.png`;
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
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {cleanId && (
          <button
            type="button"
            onClick={() => copyText(cleanId, 'id')}
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            {copiedId ? (
              <Check className="h-3 w-3 text-emerald-600" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
            {copiedId ? 'UPI ID Copied' : `Copy UPI ID (${cleanId})`}
          </button>
        )}

        <button
          type="button"
          onClick={() => copyText(amountText, 'amt')}
          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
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
            className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-60"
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

      <p className="text-[11px] text-slate-600">
        Scan the QR code in your UPI app (or tap <strong>Save QR to Gallery</strong> / <strong>Copy UPI ID</strong>) to pay <strong>{amountLabel}</strong> directly to the shop.
      </p>
    </div>
  );
}
