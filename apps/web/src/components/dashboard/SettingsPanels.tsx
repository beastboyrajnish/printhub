'use client';

import React, { useState } from 'react';
import { ShopPricingConfig } from '@printhub/shared';
import { apiFetch } from '@/lib/api';
import { StatusBadge } from '@/components/StatusBadge';

export function PricingSettingsPanel({
  token,
  pricing,
  onSaved,
}: {
  token: string;
  pricing: ShopPricingConfig;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<ShopPricingConfig>(pricing);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMsg(null);
    try {
      await apiFetch('/shops/me/pricing', {
        method: 'PUT',
        token,
        body: JSON.stringify(form),
      });
      setMsg('Shop pricing updated. Customer QR page reflects changes immediately.');
      onSaved();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Failed to save pricing.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={save}
      className="space-y-5 rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
    >
      <div>
        <h2 className="text-base font-bold text-slate-900">
          Shop Printing Rates (₹ INR)
        </h2>
        <p className="text-xs text-slate-500">
          All customer calculations use these shop-specific rates directly.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className="block text-xs font-semibold text-slate-700">
            A4 Black &amp; White (₹/page)
          </label>
          <input
            type="number"
            step="0.25"
            min={0}
            value={form.rate_a4_bw}
            onChange={(e) =>
              setForm((f) => ({ ...f, rate_a4_bw: Number(e.target.value) }))
            }
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700">
            A4 Colour (₹/page)
          </label>
          <input
            type="number"
            step="0.25"
            min={0}
            value={form.rate_a4_color}
            onChange={(e) =>
              setForm((f) => ({ ...f, rate_a4_color: Number(e.target.value) }))
            }
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700">
            Double-sided Discount (₹/sheet)
          </label>
          <input
            type="number"
            step="0.25"
            min={0}
            value={form.double_sided_discount_per_page}
            onChange={(e) =>
              setForm((f) => ({
                ...f,
                double_sided_discount_per_page: Number(e.target.value),
              }))
            }
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
        <div>
          <label className="block text-xs font-semibold text-slate-700">
            Aadhaar A4 Template (₹)
          </label>
          <input
            type="number"
            step="1"
            min={0}
            value={form.template_rates.aadhaar ?? 20}
            onChange={(e) =>
              setForm((f) => ({
                ...f,
                template_rates: {
                  ...f.template_rates,
                  aadhaar: Number(e.target.value),
                },
              }))
            }
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700">
            College / ID Card Template (₹)
          </label>
          <input
            type="number"
            step="1"
            min={0}
            value={form.template_rates.id_card ?? 25}
            onChange={(e) =>
              setForm((f) => ({
                ...f,
                template_rates: {
                  ...f.template_rates,
                  id_card: Number(e.target.value),
                },
              }))
            }
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700">
            A3 B&amp;W (₹/page)
          </label>
          <input
            type="number"
            step="0.5"
            min={0}
            value={form.other_paper_rates?.A3?.bw ?? 5}
            onChange={(e) =>
              setForm((f) => ({
                ...f,
                other_paper_rates: {
                  ...f.other_paper_rates,
                  A3: {
                    bw: Number(e.target.value),
                    color: f.other_paper_rates?.A3?.color ?? 20,
                  },
                },
              }))
            }
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700">
            A3 Colour (₹/page)
          </label>
          <input
            type="number"
            step="0.5"
            min={0}
            value={form.other_paper_rates?.A3?.color ?? 20}
            onChange={(e) =>
              setForm((f) => ({
                ...f,
                other_paper_rates: {
                  ...f.other_paper_rates,
                  A3: {
                    bw: f.other_paper_rates?.A3?.bw ?? 5,
                    color: Number(e.target.value),
                  },
                },
              }))
            }
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700">
            Extra Copy Discount (%)
          </label>
          <input
            type="number"
            step="1"
            min={0}
            max={90}
            value={form.additional_copy_discount_percent}
            onChange={(e) =>
              setForm((f) => ({
                ...f,
                additional_copy_discount_percent: Number(e.target.value),
              }))
            }
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
      </div>

      {msg && <p className="text-xs font-medium text-blue-700">{msg}</p>}

      <button
        type="submit"
        disabled={saving}
        className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
      >
        {saving ? 'Saving...' : 'Save Pricing Settings'}
      </button>
    </form>
  );
}

export function UpiAndProfilePanel({
  token,
  shop,
  mode,
  onSaved,
}: {
  token: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  shop: any;
  mode: 'upi' | 'profile';
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    name: shop.name || '',
    description: shop.description || '',
    address: shop.address || '',
    city: shop.city || '',
    contactPhone: shop.contact_phone || '',
    brandColor: shop.brand_color || '#2563EB',
    acceptanceMode: shop.acceptance_mode || 'manual',
    cashPolicy: shop.cash_policy || 'at_pickup',
    upiId: shop.upi_id || '',
  });
  const [msg, setMsg] = useState<string | null>(null);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    await apiFetch('/shops/me/profile', {
      method: 'PATCH',
      token,
      body: JSON.stringify(form),
    });
    setMsg('Saved successfully.');
    onSaved();
  }

  async function uploadAsset(kind: 'logo' | 'upi-qr', file: File) {
    const fd = new FormData();
    fd.append('file', file);
    if (kind === 'upi-qr' && form.upiId) {
      fd.append('upiId', form.upiId);
    }
    await apiFetch(`/shops/me/${kind}`, {
      method: 'POST',
      token,
      body: fd,
    });
    setMsg(`Uploaded ${kind === 'logo' ? 'shop logo' : 'UPI QR'} image.`);
    onSaved();
  }

  if (mode === 'upi') {
    return (
      <div className="space-y-5 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-base font-bold text-slate-900">
          UPI QR &amp; Cash Payment Rules
        </h2>
        <div className="grid gap-6 md:grid-cols-2">
          <div className="space-y-4">
            <form onSubmit={saveProfile} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Shop UPI ID
                </label>
                <input
                  type="text"
                  value={form.upiId}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, upiId: e.target.value }))
                  }
                  placeholder="yourshop@upi"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Cash Collection Policy
                </label>
                <select
                  value={form.cashPolicy}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, cashPolicy: e.target.value }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="at_pickup">Collect Cash at Pickup</option>
                  <option value="before_printing">Collect Cash Before Printing</option>
                </select>
              </div>
              <button
                type="submit"
                className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
              >
                Save Payment Rules
              </button>
            </form>

            <div className="border-t border-slate-200 pt-3">
              <label className="block text-xs font-semibold text-slate-700">
                Upload Your Static UPI QR Code Image (PNG/JPG)
              </label>
              <input
                type="file"
                accept="image/png,image/jpeg"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) uploadAsset('upi-qr', f);
                }}
                className="mt-2 block text-xs"
              />
            </div>
            {msg && <p className="text-xs font-medium text-blue-700">{msg}</p>}
          </div>

          <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 p-5">
            {shop.upiQrUrl ? (
              <img
                src={shop.upiQrUrl}
                alt="Shop UPI QR"
                className="h-48 w-48 rounded-lg border border-slate-200 bg-white p-2"
              />
            ) : (
              <p className="text-xs text-slate-500">No UPI QR uploaded yet.</p>
            )}
            <p className="mt-2 text-xs text-slate-600">
              Note: Static UPI QR payments require manual verification in your UPI app.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <form
        onSubmit={saveProfile}
        className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-2"
      >
        <h2 className="text-base font-bold text-slate-900">
          Shop Profile, Branding &amp; Acceptance Mode
        </h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Shop Name
            </label>
            <input
              type="text"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Contact Phone
            </label>
            <input
              type="text"
              value={form.contactPhone}
              onChange={(e) =>
                setForm((f) => ({ ...f, contactPhone: e.target.value }))
              }
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700">
            Address
          </label>
          <input
            type="text"
            value={form.address}
            onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Brand Accent Colour
            </label>
            <input
              type="color"
              value={form.brandColor}
              onChange={(e) =>
                setForm((f) => ({ ...f, brandColor: e.target.value }))
              }
              className="mt-1 h-10 w-24 rounded border border-slate-300 p-1"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Order Acceptance Mode
            </label>
            <select
              value={form.acceptanceMode}
              onChange={(e) =>
                setForm((f) => ({ ...f, acceptanceMode: e.target.value }))
              }
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="manual">Manual Acceptance (Recommended)</option>
              <option value="auto">
                Automatic (Verified / Cash-at-Pickup Only)
              </option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700">
            Upload Shop Logo (PNG/JPG)
          </label>
          <input
            type="file"
            accept="image/png,image/jpeg"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) uploadAsset('logo', f);
            }}
            className="mt-1 block text-xs"
          />
        </div>

        {msg && <p className="text-xs font-medium text-blue-700">{msg}</p>}

        <button
          type="submit"
          className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
        >
          Save Profile &amp; Branding
        </button>
      </form>

      {/* Printable Shop QR Poster */}
      <div className="flex flex-col items-center rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        <span className="text-xs font-bold uppercase tracking-wide text-blue-600">
          Your Customer QR Code
        </span>
        <h3 className="mt-1 font-bold text-slate-900">{shop.name}</h3>
        {shop.qrDataUrl && (
          <img
            src={shop.qrDataUrl}
            alt="Shop QR Code"
            className="mt-4 h-48 w-48 rounded-xl border border-slate-200 p-2"
          />
        )}
        <a
          href={shop.shopUrl}
          target="_blank"
          rel="noreferrer"
          className="mt-3 break-all text-xs font-medium text-blue-600 hover:underline"
        >
          {shop.shopUrl}
        </a>
        <a
          href={shop.qrDataUrl}
          download={`${shop.slug}-qr.png`}
          className="mt-4 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          Download QR Poster Image
        </a>
      </div>
    </div>
  );
}

export function SubscriptionPanel({
  token,
  subscription,
  onReload,
}: {
  token: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  subscription: any;
  onReload: () => void;
}) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [details, setDetails] = useState<{ payments: any[]; planDetails: any } | null>(null);
  const [refInput, setRefInput] = useState('');
  const [busy, setBusy] = useState(false);

  React.useEffect(() => {
    apiFetch<{ payments: unknown[]; planDetails: unknown }>('/subscriptions/me', {
      token,
    })
      .then(setDetails)
      .catch(() => {});
  }, [token, subscription]);

  async function handleRenew() {
    setBusy(true);
    try {
      await apiFetch('/subscriptions/me/renew', {
        method: 'POST',
        token,
        body: JSON.stringify({ paymentReference: refInput }),
      });
      setRefInput('');
      onReload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Print Hub Shop Plan — ₹199 / month
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              15-day free trial • ₹0 customer platform fee • Separate from customer print payments.
            </p>
          </div>
          {subscription && <StatusBadge value={subscription.status} />}
        </div>

        {subscription && (
          <div className="mt-4 grid gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs sm:grid-cols-3">
            <div>
              <span className="text-slate-500">Trial Started</span>
              <p className="font-semibold text-slate-900">
                {new Date(subscription.trial_starts_at).toLocaleDateString()}
              </p>
            </div>
            <div>
              <span className="text-slate-500">Trial Expiry</span>
              <p className="font-semibold text-slate-900">
                {new Date(subscription.trial_ends_at).toLocaleDateString()}
              </p>
            </div>
            <div>
              <span className="text-slate-500">Current Paid Period End</span>
              <p className="font-semibold text-slate-900">
                {subscription.current_period_end
                  ? new Date(subscription.current_period_end).toLocaleDateString()
                  : 'On Trial'}
              </p>
            </div>
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <input
            type="text"
            value={refInput}
            onChange={(e) => setRefInput(e.target.value)}
            placeholder="Payment Reference / UTR (Optional)"
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
          <button
            disabled={busy}
            onClick={handleRenew}
            className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
          >
            {busy ? 'Recording Renewal...' : 'Record ₹199 Monthly Renewal (30 Days)'}
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h3 className="text-sm font-bold text-slate-900">
          Subscription Payment History
        </h3>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2">Amount</th>
                <th className="px-3 py-2">Reference</th>
                <th className="px-3 py-2">Period</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!details?.payments?.length ? (
                <tr>
                  <td colSpan={4} className="px-3 py-4 text-center text-slate-500">
                    No subscription payments recorded yet.
                  </td>
                </tr>
              ) : (
                details.payments.map((p) => (
                  <tr key={p.id}>
                    <td className="px-3 py-2 font-semibold">₹{p.amount_inr}</td>
                    <td className="px-3 py-2">{p.payment_reference}</td>
                    <td className="px-3 py-2">
                      {new Date(p.period_start).toLocaleDateString()} –{' '}
                      {new Date(p.period_end).toLocaleDateString()}
                    </td>
                    <td className="px-3 py-2">
                      <StatusBadge value={p.status} />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
