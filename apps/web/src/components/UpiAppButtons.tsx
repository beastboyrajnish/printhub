'use client';

import React from 'react';
import { Smartphone } from 'lucide-react';

export function buildUpiAppLinks(params: {
  upiId: string;
  shopName: string;
  amount: number;
  note?: string;
}) {
  const query = new URLSearchParams({
    pa: params.upiId.trim(),
    pn: params.shopName.slice(0, 60),
    cu: 'INR',
  });
  if (Number.isFinite(params.amount) && params.amount > 0) {
    query.set('am', params.amount.toFixed(2));
  }
  if (params.note?.trim()) {
    query.set('tn', params.note.trim().slice(0, 50));
  }
  const qs = query.toString();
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
}: {
  upiId: string;
  shopName: string;
  amount: number;
  note?: string;
}) {
  if (!upiId.trim() || !(amount > 0)) {
    return null;
  }

  const links = buildUpiAppLinks({ upiId, shopName, amount, note });
  const amountLabel = `₹${amount.toFixed(2)}`;

  return (
    <div className="space-y-2">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
        <Smartphone className="h-3.5 w-3.5 text-blue-600" />
        Pay {amountLabel} Directly via App (Mobile)
      </p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <a
          href={links.gpay}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 shadow-sm hover:border-blue-400 hover:bg-blue-50"
        >
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-blue-600" />
          Google Pay
        </a>
        <a
          href={links.phonepe}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#5F259F] px-3 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#4c1d80]"
        >
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-white" />
          PhonePe
        </a>
        <a
          href={links.paytm}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#00BAF2] px-3 py-2 text-xs font-bold text-slate-950 shadow-sm hover:bg-[#00a2d4]"
        >
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#002970]" />
          Paytm
        </a>
        <a
          href={links.generic}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-700"
        >
          Any UPI App
        </a>
      </div>
    </div>
  );
}
