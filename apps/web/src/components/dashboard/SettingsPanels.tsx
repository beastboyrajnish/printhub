'use client';

import React, { useState } from 'react';
import { ShopPricingConfig } from '@printhub/shared';
import { apiFetch, resolveApiAssetUrl } from '@/lib/api';
import {
  GatewayEnvironment,
  GatewayProvider,
  GatewayStatus,
  getGatewayLabel,
  openCashfreeCheckoutModal,
  openPaytmCheckoutModal,
  openRazorpayCheckoutModal,
} from '@/lib/razorpay';
import { StatusBadge } from '@/components/StatusBadge';
import { ShopQrThemeStudio } from '@/components/dashboard/ShopQrThemeStudio';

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
        body: JSON.stringify({
          ...form,
          double_sided_discount_per_page: 0,
          additional_copy_discount_percent: 0,
          bulk_rules: [],
        }),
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

      <div className="grid gap-4 sm:grid-cols-4">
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
            Double-Side B&amp;W (₹/page)
          </label>
          <input
            type="number"
            step="0.25"
            min={0}
            value={form.double_sided_rates?.bw ?? form.rate_a4_bw}
            onChange={(e) =>
              setForm((f) => ({
                ...f,
                double_sided_rates: {
                  bw: Number(e.target.value),
                  color: f.double_sided_rates?.color ?? f.rate_a4_color,
                },
              }))
            }
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700">
            Double-Side Colour (₹/page)
          </label>
          <input
            type="number"
            step="0.25"
            min={0}
            value={form.double_sided_rates?.color ?? form.rate_a4_color}
            onChange={(e) =>
              setForm((f) => ({
                ...f,
                double_sided_rates: {
                  bw: f.double_sided_rates?.bw ?? f.rate_a4_bw,
                  color: Number(e.target.value),
                },
              }))
            }
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className="block text-xs font-semibold text-slate-700">
            Card Print — Aadhaar / ID Card (₹)
          </label>
          <input
            type="number"
            step="1"
            min={0}
            value={form.template_rates.aadhaar ?? 20}
            onChange={(e) => {
              const rate = Number(e.target.value);
              setForm((f) => ({
                ...f,
                template_rates: {
                  ...f.template_rates,
                  aadhaar: rate,
                  pan: 0,
                  id_card: rate,
                },
              }));
            }}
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
      </div>

      <p className="text-xs text-slate-500">
        PAN Card prints use your normal A4 B&amp;W or Colour rate automatically.
      </p>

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
  pricing,
  mode,
  onSaved,
}: {
  token: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  shop: any;
  pricing?: ShopPricingConfig | null;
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
    acceptanceMode: shop.acceptance_mode || 'auto',
    cashPolicy: shop.cash_policy || 'at_pickup',
    upiId: shop.upi_id || '',
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [profileErr, setProfileErr] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingAsset, setUploadingAsset] = useState<'logo' | 'upi-qr' | null>(null);
  const [qrBust, setQrBust] = useState<number>(0);

  React.useEffect(() => {
    setForm({
      name: shop.name || '',
      description: shop.description || '',
      address: shop.address || '',
      city: shop.city || '',
      contactPhone: shop.contact_phone || '',
      brandColor: shop.brand_color || '#2563EB',
      acceptanceMode: shop.acceptance_mode || 'auto',
      cashPolicy: shop.cash_policy || 'at_pickup',
      upiId: shop.upi_id || '',
    });
  }, [shop]);
  const [gwConfig, setGwConfig] = useState<{
    provider: GatewayProvider;
    environment: GatewayEnvironment;
    isEnabled: boolean;
    simulatorEnabled: boolean;
    keyId: string;
    keySecret: string;
    hasKeySecret: boolean;
    effectiveProvider?: GatewayProvider;
    effectiveMode?: string;
    effectiveSource?: string;
  }>({
    provider: 'cashfree',
    environment: 'sandbox',
    isEnabled: true,
    simulatorEnabled: false,
    keyId: '',
    keySecret: '',
    hasKeySecret: false,
  });
  const [gwBusy, setGwBusy] = useState(false);
  const [gwMsg, setGwMsg] = useState<string | null>(null);
  const [gwErr, setGwErr] = useState<string | null>(null);

  React.useEffect(() => {
    if (mode !== 'upi') return;
    apiFetch<{
      provider?: GatewayProvider;
      environment?: GatewayEnvironment;
      isEnabled: boolean;
      simulatorEnabled: boolean;
      keyId: string | null;
      hasKeySecret: boolean;
      effectiveStatus?: { provider: GatewayProvider; mode: string; source: string };
    }>('/shops/me/payment-gateway', { token })
      .then((res) => {
        setGwConfig({
          provider: res.provider || res.effectiveStatus?.provider || 'cashfree',
          environment: res.environment || 'sandbox',
          isEnabled: res.isEnabled,
          simulatorEnabled: res.simulatorEnabled,
          keyId: res.keyId || '',
          keySecret: '',
          hasKeySecret: res.hasKeySecret,
          effectiveProvider: res.effectiveStatus?.provider,
          effectiveMode: res.effectiveStatus?.mode,
          effectiveSource: res.effectiveStatus?.source,
        });
      })
      .catch(() => null);
  }, [mode, token]);

  async function saveGateway(e: React.FormEvent) {
    e.preventDefault();
    setGwBusy(true);
    setGwMsg(null);
    setGwErr(null);
    try {
      const saved = await apiFetch<{
        provider?: GatewayProvider;
        environment?: GatewayEnvironment;
        isEnabled: boolean;
        simulatorEnabled: boolean;
        keyId: string | null;
        hasKeySecret: boolean;
        effectiveStatus?: { provider: GatewayProvider; mode: string; source: string };
      }>('/shops/me/payment-gateway', {
        method: 'PUT',
        token,
        body: JSON.stringify({
          provider: gwConfig.provider,
          environment: gwConfig.environment,
          isEnabled: gwConfig.isEnabled,
          simulatorEnabled: gwConfig.simulatorEnabled,
          keyId: gwConfig.keyId,
          keySecret: gwConfig.keySecret || undefined,
        }),
      });
      setGwConfig({
        provider: saved.provider || gwConfig.provider,
        environment: saved.environment || gwConfig.environment,
        isEnabled: saved.isEnabled,
        simulatorEnabled: saved.simulatorEnabled,
        keyId: saved.keyId || '',
        keySecret: '',
        hasKeySecret: saved.hasKeySecret,
        effectiveProvider: saved.effectiveStatus?.provider,
        effectiveMode: saved.effectiveStatus?.mode,
        effectiveSource: saved.effectiveStatus?.source,
      });
      setGwMsg(
        `Shop ${getGatewayLabel(gwConfig.provider)} gateway settings saved.`,
      );
      onSaved();
    } catch (err) {
      setGwErr(err instanceof Error ? err.message : 'Failed to save gateway settings.');
    } finally {
      setGwBusy(false);
    }
  }

  async function testShopGateway() {
    setGwBusy(true);
    setGwMsg(null);
    setGwErr(null);
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>(
        '/shops/me/payment-gateway/test',
        {
          method: 'POST',
          token,
          body: JSON.stringify({
            provider: gwConfig.provider,
            environment: gwConfig.environment,
            keyId: gwConfig.keyId || undefined,
            keySecret: gwConfig.keySecret || undefined,
          }),
        },
      );
      setGwMsg(res.message);
    } catch (err) {
      setGwErr(err instanceof Error ? err.message : 'Connection test failed.');
    } finally {
      setGwBusy(false);
    }
  }

  async function clearShopGatewayKeys() {
    if (!confirm('Clear your custom payment gateway keys and use platform defaults?')) return;
    setGwBusy(true);
    setGwMsg(null);
    setGwErr(null);
    try {
      const saved = await apiFetch<{
        provider?: GatewayProvider;
        environment?: GatewayEnvironment;
        isEnabled: boolean;
        simulatorEnabled: boolean;
        keyId: string | null;
        hasKeySecret: boolean;
        effectiveStatus?: { provider: GatewayProvider; mode: string; source: string };
      }>('/shops/me/payment-gateway', {
        method: 'PUT',
        token,
        body: JSON.stringify({ clearKeys: true }),
      });
      setGwConfig({
        provider: saved.provider || 'cashfree',
        environment: saved.environment || 'sandbox',
        isEnabled: saved.isEnabled,
        simulatorEnabled: saved.simulatorEnabled,
        keyId: '',
        keySecret: '',
        hasKeySecret: false,
        effectiveProvider: saved.effectiveStatus?.provider,
        effectiveMode: saved.effectiveStatus?.mode,
        effectiveSource: saved.effectiveStatus?.source,
      });
      setGwMsg('Cleared custom shop gateway keys.');
      onSaved();
    } catch (err) {
      setGwErr(err instanceof Error ? err.message : 'Failed to clear keys.');
    } finally {
      setGwBusy(false);
    }
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    setMsg(null);
    setProfileErr(null);
    try {
      await apiFetch('/shops/me/profile', {
        method: 'PATCH',
        token,
        body: JSON.stringify(form),
      });
      setQrBust(Date.now());
      setMsg('Saved payment & UPI settings successfully.');
      onSaved();
    } catch (err) {
      setProfileErr(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSavingProfile(false);
    }
  }

  async function uploadAsset(kind: 'logo' | 'upi-qr', file: File) {
    setUploadingAsset(kind);
    setMsg(null);
    setProfileErr(null);
    try {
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
      setQrBust(Date.now());
      setMsg(`Uploaded ${kind === 'logo' ? 'shop logo' : 'UPI QR'} image successfully.`);
      onSaved();
    } catch (err) {
      setProfileErr(err instanceof Error ? err.message : `Failed to upload ${kind} image.`);
    } finally {
      setUploadingAsset(null);
    }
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
                disabled={savingProfile}
                className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {savingProfile ? 'Saving...' : 'Save Payment Rules'}
              </button>
            </form>

            <div className="border-t border-slate-200 pt-3">
              <label className="block text-xs font-semibold text-slate-700">
                Upload Your Static UPI QR Code Image (PNG/JPG/WebP)
              </label>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={uploadingAsset !== null}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) uploadAsset('upi-qr', f);
                }}
                className="mt-2 block text-xs"
              />
              {uploadingAsset === 'upi-qr' && (
                <p className="mt-1 text-xs font-medium text-slate-600">
                  Uploading QR image...
                </p>
              )}
            </div>
            {msg && (
              <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
                {msg}
              </p>
            )}
            {profileErr && (
              <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
                {profileErr}
              </p>
            )}
          </div>

          <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 p-5">
            {shop.upiQrUrl ? (
              <img
                src={
                  resolveApiAssetUrl(
                    qrBust ? `${shop.upiQrUrl}?v=${qrBust}` : shop.upiQrUrl,
                  ) || undefined
                }
                alt="Shop UPI QR"
                className="h-48 w-48 rounded-lg border border-slate-200 bg-white p-2 object-contain"
              />
            ) : (
              <p className="text-xs text-slate-500">No UPI QR uploaded yet.</p>
            )}
            <p className="mt-2 text-xs text-slate-600">
              Customers can scan this UPI QR directly on their order screen.
            </p>
          </div>
        </div>

        {/* Shopkeeper Automatic Gateway Config */}
        <form
          onSubmit={saveGateway}
          className="space-y-4 border-t border-slate-200 pt-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Automatic Payment Gateway (Cashfree / PhonePe PG / Paytm PG / Razorpay)
              </h3>
              <p className="text-xs text-slate-600">
                Add your own Cashfree, PhonePe PG, Paytm PG, or Razorpay API credentials so GPay, PhonePe, Paytm &amp; Card payments verify automatically and settle into your account.
              </p>
            </div>
            <span className="rounded-full bg-blue-50 px-2.5 py-1 text-[11px] font-bold uppercase text-blue-700">
              {gwConfig.effectiveProvider || gwConfig.provider} • {gwConfig.effectiveMode || 'checking'} ({gwConfig.effectiveSource || 'platform'})
            </span>
          </div>

          <div className="flex flex-wrap gap-5 text-xs font-medium text-slate-800">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={gwConfig.isEnabled}
                onChange={(e) =>
                  setGwConfig((g) => ({ ...g, isEnabled: e.target.checked }))
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
              Accept Online Gateway Payments on Customer QR Page
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={gwConfig.simulatorEnabled}
                onChange={(e) =>
                  setGwConfig((g) => ({
                    ...g,
                    simulatorEnabled: e.target.checked,
                  }))
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
              Enable Test Simulator (if no keys saved)
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Gateway Provider
              </label>
              <select
                value={gwConfig.provider}
                onChange={(e) =>
                  setGwConfig((g) => ({
                    ...g,
                    provider: e.target.value as GatewayProvider,
                  }))
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
              >
                <option value="cashfree">Cashfree PG</option>
                <option value="phonepe">PhonePe PG v2</option>
                <option value="paytm">Paytm PG</option>
                <option value="razorpay">Razorpay</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Environment
              </label>
              <select
                value={gwConfig.environment}
                onChange={(e) =>
                  setGwConfig((g) => ({
                    ...g,
                    environment: e.target.value as GatewayEnvironment,
                  }))
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
              >
                <option value="sandbox">Sandbox (Test Keys)</option>
                <option value="production">Production (Live Keys)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                {gwConfig.provider === 'phonepe'
                  ? 'PhonePe Client ID'
                  : gwConfig.provider === 'paytm'
                    ? 'Paytm Merchant ID (MID)'
                    : gwConfig.provider === 'razorpay'
                      ? 'Razorpay Key ID'
                      : 'Cashfree App ID'}{' '}
                (Optional)
              </label>
              <input
                type="text"
                value={gwConfig.keyId}
                onChange={(e) =>
                  setGwConfig((g) => ({ ...g, keyId: e.target.value }))
                }
                placeholder={
                  gwConfig.provider === 'phonepe'
                    ? 'PhonePe Client ID'
                    : gwConfig.provider === 'paytm'
                      ? 'Paytm Merchant ID (MID)'
                      : gwConfig.provider === 'razorpay'
                        ? 'rzp_live_... or rzp_test_...'
                        : 'Cashfree App ID (x-client-id)'
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                {gwConfig.provider === 'phonepe'
                  ? 'PhonePe Client Secret'
                  : gwConfig.provider === 'paytm'
                    ? 'Paytm Merchant Key'
                    : gwConfig.provider === 'razorpay'
                      ? 'Razorpay Key Secret'
                      : 'Cashfree Secret Key'}{' '}
                {gwConfig.hasKeySecret && (
                  <span className="text-emerald-700">(Saved &amp; Encrypted)</span>
                )}
              </label>
              <input
                type="password"
                value={gwConfig.keySecret}
                onChange={(e) =>
                  setGwConfig((g) => ({ ...g, keySecret: e.target.value }))
                }
                placeholder={
                  gwConfig.hasKeySecret
                    ? 'Leave blank to keep existing secret'
                    : gwConfig.provider === 'phonepe'
                      ? 'Enter PhonePe Client Secret'
                      : gwConfig.provider === 'paytm'
                        ? 'Enter Paytm Merchant Key'
                        : gwConfig.provider === 'razorpay'
                          ? 'Enter Razorpay Key Secret'
                          : 'Enter Cashfree Secret Key (x-client-secret)'
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
              />
            </div>
          </div>

          {gwMsg && (
            <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
              {gwMsg}
            </p>
          )}
          {gwErr && (
            <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
              {gwErr}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="submit"
              disabled={gwBusy}
              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {gwBusy ? 'Saving...' : 'Save Gateway Settings'}
            </button>
            <button
              type="button"
              disabled={gwBusy}
              onClick={testShopGateway}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Test Connection
            </button>
            {gwConfig.keyId && (
              <button
                type="button"
                disabled={gwBusy}
                onClick={clearShopGatewayKeys}
                className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
              >
                Use Platform Default
              </button>
            )}
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <form
        onSubmit={saveProfile}
        className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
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
              <option value="auto">
                Automatic (Accept &amp; Queue Immediately)
              </option>
              <option value="manual">Manual Acceptance</option>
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

      <ShopQrThemeStudio
        shop={shop}
        pricing={pricing}
        brandColorOverride={form.brandColor}
      />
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
  const [details, setDetails] = useState<{ payments: any[]; planDetails: any; gatewayStatus?: GatewayStatus } | null>(null);
  const [refInput, setRefInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [payMsg, setPayMsg] = useState<string | null>(null);
  const [payErr, setPayErr] = useState<string | null>(null);
  const [simOrderId, setSimOrderId] = useState<string | null>(null);
  const [simProvider, setSimProvider] = useState<GatewayProvider>('razorpay');

  React.useEffect(() => {
    apiFetch<{ payments: unknown[]; planDetails: unknown; gatewayStatus?: GatewayStatus }>('/subscriptions/me', {
      token,
    })
      .then(setDetails)
      .catch(() => {});
  }, [token, subscription]);

  async function handleGatewayRenew() {
    setBusy(true);
    setPayErr(null);
    setPayMsg(null);
    try {
      const gwOrder = await apiFetch<{
        provider: GatewayProvider;
        environment?: GatewayEnvironment;
        gatewayOrderId: string;
        paymentSessionId?: string;
        redirectUrl?: string;
        amountPaise: number;
        amountInr: number;
        keyId: string | null;
        isSimulated: boolean;
        shopName: string;
        contactEmail: string | null;
        contactPhone: string | null;
      }>('/subscriptions/me/gateway/order', {
        method: 'POST',
        token,
      });

      if (gwOrder.isSimulated) {
        setSimProvider(gwOrder.provider || 'razorpay');
        setSimOrderId(gwOrder.gatewayOrderId);
        setBusy(false);
        return;
      }

      if (gwOrder.provider === 'phonepe') {
        if (!gwOrder.redirectUrl) {
          throw new Error('PhonePe checkout URL missing on server.');
        }
        window.location.href = gwOrder.redirectUrl;
        return;
      }

      if (gwOrder.provider === 'paytm') {
        if (!gwOrder.paymentSessionId || !gwOrder.keyId) {
          throw new Error('Paytm transaction token missing on server.');
        }
        await openPaytmCheckoutModal({
          mid: gwOrder.keyId,
          environment: gwOrder.environment || 'sandbox',
          orderId: gwOrder.gatewayOrderId,
          txnToken: gwOrder.paymentSessionId,
          amountInr: gwOrder.amountInr,
          onComplete: async () => {
            await apiFetch('/subscriptions/me/gateway/verify', {
              method: 'POST',
              token,
              body: JSON.stringify({
                gatewayOrderId: gwOrder.gatewayOrderId,
              }),
            });
            setPayMsg('Subscription renewed for 30 days via Paytm PG!');
            onReload();
          },
          onDismiss: () => setBusy(false),
        });
        return;
      }

      if (gwOrder.provider === 'cashfree') {
        if (!gwOrder.paymentSessionId) {
          throw new Error('Cashfree payment session missing on server.');
        }
        await openCashfreeCheckoutModal({
          environment: gwOrder.environment || 'sandbox',
          paymentSessionId: gwOrder.paymentSessionId,
          onComplete: async () => {
            await apiFetch('/subscriptions/me/gateway/verify', {
              method: 'POST',
              token,
              body: JSON.stringify({
                gatewayOrderId: gwOrder.gatewayOrderId,
              }),
            });
            setPayMsg('Subscription renewed for 30 days via Cashfree!');
            onReload();
          },
        });
        return;
      }

      if (!gwOrder.keyId) {
        throw new Error('Gateway keys are not configured on the server.');
      }

      await openRazorpayCheckoutModal({
        keyId: gwOrder.keyId,
        amountPaise: gwOrder.amountPaise,
        gatewayOrderId: gwOrder.gatewayOrderId,
        name: 'Print Hub Subscription',
        description: `${gwOrder.shopName} — Monthly Plan (30 Days)`,
        prefill: {
          email: gwOrder.contactEmail || undefined,
          contact: gwOrder.contactPhone || undefined,
        },
        onSuccess: async (resp) => {
          await apiFetch('/subscriptions/me/gateway/verify', {
            method: 'POST',
            token,
            body: JSON.stringify({
              gatewayOrderId: resp.razorpay_order_id,
              gatewayPaymentId: resp.razorpay_payment_id,
              signature: resp.razorpay_signature,
            }),
          });
          setPayMsg('Subscription renewed for 30 days via Razorpay!');
          onReload();
        },
        onDismiss: () => setBusy(false),
      });
    } catch (err) {
      setPayErr(err instanceof Error ? err.message : 'Unable to start online payment.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmSimRenew() {
    if (!simOrderId) return;
    setBusy(true);
    setPayErr(null);
    try {
      await apiFetch('/subscriptions/me/gateway/simulate', {
        method: 'POST',
        token,
        body: JSON.stringify({ gatewayOrderId: simOrderId }),
      });
      setSimOrderId(null);
      setPayMsg(
        `Subscription activated for 30 days (${getGatewayLabel(simProvider)} Test Simulator).`,
      );
      onReload();
    } catch (err) {
      setPayErr(err instanceof Error ? err.message : 'Simulation failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRenew() {
    setBusy(true);
    setPayErr(null);
    try {
      await apiFetch('/subscriptions/me/renew', {
        method: 'POST',
        token,
        body: JSON.stringify({ paymentReference: refInput }),
      });
      setRefInput('');
      setPayMsg('Manual renewal recorded.');
      onReload();
    } catch (err) {
      setPayErr(err instanceof Error ? err.message : 'Renewal failed.');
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

        <div className="mt-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/70 p-4">
            <div>
              <p className="text-xs font-bold text-slate-900">
                Automatic Online Payment (
                {getGatewayLabel(details?.gatewayStatus?.provider)}{' '}
                — UPI / Card / Netbanking)
              </p>
              <p className="mt-0.5 text-[11px] text-slate-600">
                Gateway Mode:{' '}
                <strong className="uppercase">
                  {details?.gatewayStatus?.mode || 'checking'}
                </strong>
                {!details?.gatewayStatus?.available &&
                  ' — Ask Platform Admin to configure gateway keys or enable Test Simulator.'}
              </p>
            </div>
            <button
              type="button"
              disabled={busy || !details?.gatewayStatus?.available}
              onClick={handleGatewayRenew}
              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {busy
                ? 'Opening Checkout...'
                : `Pay ₹199 Now via ${getGatewayLabel(details?.gatewayStatus?.provider)}`}
            </button>
          </div>

          {simOrderId && (
            <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
              <p className="font-bold">
                {getGatewayLabel(simProvider)} Test Simulator (Order: {simOrderId})
              </p>
              <p>
                Gateway keys are not set; confirm below to verify HMAC signature and activate 30 days.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleConfirmSimRenew}
                  className="rounded-lg bg-emerald-600 px-3.5 py-2 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  Confirm Test Payment (₹199)
                </button>
                <button
                  type="button"
                  onClick={() => setSimOrderId(null)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-semibold text-slate-700"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {payMsg && (
            <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
              {payMsg}
            </p>
          )}
          {payErr && (
            <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
              {payErr}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
            <input
              type="text"
              value={refInput}
              onChange={(e) => setRefInput(e.target.value)}
              placeholder="Offline UTR / Manual Ref (Optional)"
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <button
              disabled={busy}
              onClick={handleRenew}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Record Manual Renewal
            </button>
          </div>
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
                <th className="px-3 py-2">Provider</th>
                <th className="px-3 py-2">Reference / Payment ID</th>
                <th className="px-3 py-2">Period</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!details?.payments?.length ? (
                <tr>
                  <td colSpan={5} className="px-3 py-4 text-center text-slate-500">
                    No subscription payments recorded yet.
                  </td>
                </tr>
              ) : (
                details.payments.map((p) => (
                  <tr key={p.id}>
                    <td className="px-3 py-2 font-semibold">₹{p.amount_inr}</td>
                    <td className="px-3 py-2 uppercase text-slate-600">
                      {p.provider_name || 'manual'}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px]">{p.payment_reference}</td>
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
