'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  Store,
  CreditCard,
  AlertTriangle,
  BarChart3,
  ShieldCheck,
  LogOut,
  FileWarning,
  Ban,
  CheckCircle2,
  Trash2,
  KeyRound,
  IndianRupee,
} from 'lucide-react';
import { ApiError, apiFetch, clearStoredAuth, getStoredAuth } from '@/lib/api';
import { BrandLogo } from '@/components/BrandLogo';
import { StatusBadge } from '@/components/StatusBadge';
import { GatewayProvider, getGatewayLabel } from '@/lib/razorpay';

type AdminTab =
  | 'overview'
  | 'shops'
  | 'subscriptions'
  | 'orders'
  | 'gateway'
  | 'settlements'
  | 'payments'
  | 'complaints';

export default function AdminDashboardPage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [tab, setTab] = useState<AdminTab>('overview');
  const [loading, setLoading] = useState(true);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [overview, setOverview] = useState<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [shops, setShops] = useState<any[]>([]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [subscriptions, setSubscriptions] = useState<any[]>([]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [ordersData, setOrdersData] = useState<{ orders: any[]; failedJobs: any[] }>({
    orders: [],
    failedJobs: [],
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [paymentsData, setPaymentsData] = useState<{
    gatewayStatus?: {
      provider: string;
      environment?: 'sandbox' | 'production';
      configured: boolean;
      available: boolean;
      isEnabled?: boolean;
      mode: string;
      source?: string;
      keyId: string | null;
      webhookConfigured: boolean;
      simulatorEnabled?: boolean;
    };
    platformGatewayConfig?: {
      provider?: GatewayProvider;
      environment?: 'sandbox' | 'production';
      isEnabled: boolean;
      simulatorEnabled: boolean;
      keyId: string | null;
      hasKeySecret: boolean;
      hasWebhookSecret: boolean;
      updatedAt: string | null;
    };
    gatewayEvents?: any[];
    customerPayments: any[];
    subscriptionPayments: any[];
  }>({
    customerPayments: [],
    subscriptionPayments: [],
  });
  const [gwForm, setGwForm] = useState<{
    provider: GatewayProvider;
    environment: 'sandbox' | 'production';
    isEnabled: boolean;
    simulatorEnabled: boolean;
    keyId: string;
    keySecret: string;
    webhookSecret: string;
  }>({
    provider: 'cashfree',
    environment: 'sandbox',
    isEnabled: true,
    simulatorEnabled: false,
    keyId: '',
    keySecret: '',
    webhookSecret: '',
  });
  const [gwBusy, setGwBusy] = useState(false);
  const [gwMsg, setGwMsg] = useState<string | null>(null);
  const [gwErr, setGwErr] = useState<string | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [complaints, setComplaints] = useState<any[]>([]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [settlementsData, setSettlementsData] = useState<{
    summary?: {
      pendingAmountInr: number;
      pendingPaymentsCount: number;
      overdueCount: number;
      dueWithin6HoursCount: number;
      totalSettledAmountInr: number;
      totalSettledBatches: number;
    };
    shopQueues: any[];
    pendingPayments: any[];
    settlementHistory: any[];
  } | null>(null);
  const [settleShopId, setSettleShopId] = useState<string | null>(null);
  const [settleForm, setSettleForm] = useState<{
    payoutMethod: 'upi' | 'bank_transfer' | 'cashfree_payout' | 'manual';
    payoutReference: string;
    notes: string;
  }>({
    payoutMethod: 'upi',
    payoutReference: '',
    notes: '',
  });
  const [settleBusy, setSettleBusy] = useState(false);
  const [settleMsg, setSettleMsg] = useState<string | null>(null);
  const [settleErr, setSettleErr] = useState<string | null>(null);

  async function loadAll(authToken: string) {
    setLoading(true);
    try {
      const [ov, sh, sub, ord, pay, comp, stl] = await Promise.all([
        apiFetch('/admin/overview', { token: authToken }),
        apiFetch<unknown[]>('/admin/shops', { token: authToken }),
        apiFetch<unknown[]>('/admin/subscriptions', { token: authToken }),
        apiFetch<{ orders: unknown[]; failedJobs: unknown[] }>('/admin/orders', {
          token: authToken,
        }),
        apiFetch<{ customerPayments: unknown[]; subscriptionPayments: unknown[] }>(
          '/admin/payments',
          { token: authToken },
        ),
        apiFetch<unknown[]>('/admin/complaints', { token: authToken }),
        apiFetch<{
          summary?: {
            pendingAmountInr: number;
            pendingPaymentsCount: number;
            overdueCount: number;
            dueWithin6HoursCount: number;
            totalSettledAmountInr: number;
            totalSettledBatches: number;
          };
          shopQueues: unknown[];
          pendingPayments: unknown[];
          settlementHistory: unknown[];
        }>('/admin/settlements', { token: authToken }).catch(() => null),
      ]);
      setOverview(ov);
      setShops(sh);
      setSubscriptions(sub);
      setOrdersData(ord);
      setPaymentsData(pay);
      setSettlementsData(stl);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const pg = (pay as any)?.platformGatewayConfig;
      if (pg) {
        setGwForm((prev) => ({
          ...prev,
          provider:
            pg.provider === 'cashfree' ||
            pg.provider === 'phonepe' ||
            pg.provider === 'paytm' ||
            pg.provider === 'razorpay'
              ? pg.provider
              : prev.provider,
          environment: pg.environment === 'production' ? 'production' : 'sandbox',
          isEnabled: Boolean(pg.isEnabled),
          simulatorEnabled: Boolean(pg.simulatorEnabled),
          keyId: pg.keyId || '',
        }));
      }
      setComplaints(comp);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        clearStoredAuth();
        router.push('/admin/login');
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const auth = getStoredAuth();
    if (!auth || auth.user.role !== 'admin') {
      router.push('/admin/login');
      return;
    }
    setToken(auth.accessToken);
    loadAll(auth.accessToken);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function verifyShop(shopId: string, isVerified: boolean) {
    if (!token) return;
    await apiFetch(`/admin/shops/${shopId}/verify`, {
      method: 'POST',
      token,
      body: JSON.stringify({ isVerified }),
    });
    loadAll(token);
  }

  async function toggleShopStatus(
    shopId: string,
    status: 'active' | 'suspended',
  ) {
    if (!token) return;
    const reason =
      status === 'suspended'
        ? prompt('Enter suspension reason (recorded in audit logs):') ||
          'Admin suspension'
        : undefined;
    await apiFetch(`/admin/shops/${shopId}/status`, {
      method: 'POST',
      token,
      body: JSON.stringify({ status, reason }),
    });
    loadAll(token);
  }

  async function deleteShop(shopId: string, shopName: string) {
    if (!token) return;
    if (
      !confirm(
        `Permanently delete inactive shop "${shopName}" along with all its users, printers, orders, and files? This cannot be undone.`,
      )
    ) {
      return;
    }
    await apiFetch(`/admin/shops/${shopId}`, {
      method: 'DELETE',
      token,
    });
    loadAll(token);
  }

  async function extendTrial(shopId: string) {
    if (!token) return;
    const daysStr = prompt('Extend trial by how many days? (1-90)', '7');
    if (!daysStr) return;
    await apiFetch(`/admin/subscriptions/${shopId}/extend-trial`, {
      method: 'POST',
      token,
      body: JSON.stringify({ extraDays: Number(daysStr) }),
    });
    loadAll(token);
  }

  async function triggerAdminRefund(orderId: string, orderCode: string) {
    if (!token) return;
    const note =
      prompt(`Refund note for ${orderCode} (optional):`, 'Refunded by Admin') ||
      undefined;
    await apiFetch(`/admin/payments/${orderId}/refund`, {
      method: 'POST',
      token,
      body: JSON.stringify({ note }),
    });
    loadAll(token);
  }

  async function saveAdminGateway(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    setGwBusy(true);
    setGwMsg(null);
    setGwErr(null);
    try {
      await apiFetch('/admin/payments/gateway', {
        method: 'PUT',
        token,
        body: JSON.stringify({
          provider: gwForm.provider,
          environment: gwForm.environment,
          isEnabled: gwForm.isEnabled,
          simulatorEnabled: gwForm.simulatorEnabled,
          keyId: gwForm.keyId,
          keySecret: gwForm.keySecret || undefined,
          webhookSecret: gwForm.webhookSecret || undefined,
        }),
      });
      setGwForm((f) => ({ ...f, keySecret: '', webhookSecret: '' }));
      setGwMsg(
        `Platform ${getGatewayLabel(gwForm.provider)} gateway settings saved (secrets AES-256 encrypted).`,
      );
      await loadAll(token);
    } catch (err) {
      setGwErr(err instanceof Error ? err.message : 'Failed to save gateway settings.');
    } finally {
      setGwBusy(false);
    }
  }

  async function testAdminGateway() {
    if (!token) return;
    setGwBusy(true);
    setGwMsg(null);
    setGwErr(null);
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>(
        '/admin/payments/gateway/test',
        {
          method: 'POST',
          token,
          body: JSON.stringify({
            provider: gwForm.provider,
            environment: gwForm.environment,
            keyId: gwForm.keyId || undefined,
            keySecret: gwForm.keySecret || undefined,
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

  async function clearAdminGatewayKeys() {
    if (!token) return;
    if (!confirm('Remove saved payment gateway API keys from Admin settings?')) return;
    setGwBusy(true);
    setGwMsg(null);
    setGwErr(null);
    try {
      await apiFetch('/admin/payments/gateway', {
        method: 'PUT',
        token,
        body: JSON.stringify({ clearKeys: true }),
      });
      setGwForm((f) => ({ ...f, keyId: '', keySecret: '', webhookSecret: '' }));
      setGwMsg('Cleared saved payment gateway keys.');
      await loadAll(token);
    } catch (err) {
      setGwErr(err instanceof Error ? err.message : 'Failed to clear keys.');
    } finally {
      setGwBusy(false);
    }
  }

  async function updateComplaint(
    id: string,
    status: 'investigating' | 'resolved' | 'dismissed',
  ) {
    if (!token) return;
    const adminNotes = prompt('Admin resolution notes (optional):') || undefined;
    await apiFetch(`/admin/complaints/${id}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify({ status, adminNotes }),
    });
    loadAll(token);
  }

  async function submitShopSettlement(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !settleShopId) return;
    setSettleBusy(true);
    setSettleMsg(null);
    setSettleErr(null);
    try {
      const res = await apiFetch<{
        settlement: {
          settlementCode: string;
          netPayoutAmount: number;
          shopName: string;
          payoutReference: string;
        };
      }>('/admin/settlements/settle-shop', {
        method: 'POST',
        token,
        body: JSON.stringify({
          shopId: settleShopId,
          payoutMethod: settleForm.payoutMethod,
          payoutReference: settleForm.payoutReference,
          notes: settleForm.notes || undefined,
        }),
      });
      setSettleMsg(
        `Settled ₹${res.settlement.netPayoutAmount.toFixed(2)} for ${res.settlement.shopName} (${res.settlement.settlementCode} • Ref: ${res.settlement.payoutReference}).`,
      );
      setSettleShopId(null);
      setSettleForm({ payoutMethod: 'upi', payoutReference: '', notes: '' });
      await loadAll(token);
    } catch (err) {
      setSettleErr(
        err instanceof Error ? err.message : 'Failed to settle shop payout.',
      );
    } finally {
      setSettleBusy(false);
    }
  }

  if (loading && !overview) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-600">
        Loading PrinttHub Admin Panel...
      </div>
    );
  }

  const navItems: Array<{ id: AdminTab; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Analytics Overview', icon: <BarChart3 className="h-4 w-4" /> },
    { id: 'shops', label: 'Shop Management', icon: <Store className="h-4 w-4" /> },
    { id: 'subscriptions', label: 'Subscriptions & Trials', icon: <ShieldCheck className="h-4 w-4" /> },
    { id: 'orders', label: 'Orders & Print Failures', icon: <FileWarning className="h-4 w-4" /> },
    { id: 'gateway', label: 'Payment Gateway', icon: <KeyRound className="h-4 w-4" /> },
    { id: 'settlements', label: '24h Shop Settlements', icon: <IndianRupee className="h-4 w-4" /> },
    { id: 'payments', label: 'Payment Records', icon: <CreditCard className="h-4 w-4" /> },
    { id: 'complaints', label: 'Complaints & Disputes', icon: <AlertTriangle className="h-4 w-4" /> },
  ];

  return (
    <div className="flex min-h-screen bg-slate-50">
      <aside className="w-64 shrink-0 border-r border-slate-200 bg-white p-4">
        <BrandLogo size="sm" subtitle="Platform Admin" />
        <nav className="mt-6 space-y-1">
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition ${
                tab === item.id
                  ? 'bg-blue-50 text-blue-700 font-semibold'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </nav>

        <div className="mt-8 border-t border-slate-200 pt-4 space-y-2">
          <Link
            href="/"
            className="block rounded-lg px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100"
          >
            Public Site
          </Link>
          <button
            onClick={() => {
              clearStoredAuth();
              router.push('/admin/login');
            }}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50"
          >
            <LogOut className="h-3.5 w-3.5" /> Sign Out
          </button>
        </div>
      </aside>

      <main className="flex-1 p-6">
        {tab === 'overview' && overview && (
          <div className="space-y-6">
            <h1 className="text-2xl font-bold text-slate-900">
              Platform Analytics
            </h1>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-semibold text-slate-500">Total Shops</p>
                <p className="mt-1 text-2xl font-bold text-slate-900">
                  {overview.shops.total_shops}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {overview.shops.active_shops} active • {overview.shops.suspended_shops} suspended
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-semibold text-slate-500">
                  Subscription Revenue
                </p>
                <p className="mt-1 text-2xl font-bold text-slate-900">
                  ₹{overview.subscriptions.totalSubscriptionRevenueInr.toFixed(2)}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {overview.subscriptions.paid_active_count} paid • {overview.subscriptions.trial_count} trial
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-semibold text-slate-500">
                  Platform Print Orders
                </p>
                <p className="mt-1 text-2xl font-bold text-slate-900">
                  {overview.orders.total_orders}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {overview.orders.today_orders} today • {overview.orders.failed_orders} print failed
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-semibold text-slate-500">
                  Open Complaints
                </p>
                <p className="mt-1 text-2xl font-bold text-slate-900">
                  {overview.openComplaints}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {overview.orders.refund_pending_orders} refund-pending orders
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-emerald-200 bg-white p-5 shadow-sm">
              <div>
                <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                  <IndianRupee className="h-4 w-4 text-emerald-600" />
                  24h Shopkeeper Settlements Due: ₹
                  {Number(overview.settlements?.pendingAmountInr || 0).toFixed(2)}
                </h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  {overview.settlements?.pendingPaymentsCount || 0} platform-collected online order(s) awaiting payout
                  {overview.settlements?.overdueCount
                    ? ` • ${overview.settlements.overdueCount} overdue (>24h)`
                    : ' • Settle within 24 hours of payment.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTab('settlements')}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Open 24h Settlements Queue →
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-blue-200 bg-white p-5 shadow-sm">
              <div>
                <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                  <KeyRound className="h-4 w-4 text-blue-600" />
                  Cashfree Payment Gateway ({paymentsData.gatewayStatus?.mode || 'unconfigured'})
                </h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  Configure your Cashfree App ID &amp; Secret Key or enable Test Simulator for shop ₹199/mo subscriptions and customer online payments.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTab('gateway')}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                Open Payment Gateway Settings →
              </button>
            </div>
          </div>
        )}

        {tab === 'shops' && (
          <div className="space-y-4">
            <h1 className="text-xl font-bold text-slate-900">Shop Management</h1>
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Shop</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Subscription</th>
                    <th className="px-4 py-3">Orders / Printers</th>
                    <th className="px-4 py-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {shops.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900">{s.name}</p>
                        <p className="text-xs text-slate-500">
                          /shop/{s.slug} • {s.contact_phone}
                        </p>
                      </td>
                      <td className="px-4 py-3 space-x-1">
                        <StatusBadge value={s.status} />
                        {s.is_verified && <StatusBadge value="verified" />}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge value={s.subscription_status || 'trial'} />
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {s.total_orders} orders • {s.printer_count} printers
                      </td>
                      <td className="px-4 py-3 flex flex-wrap gap-2">
                        <button
                          onClick={() => verifyShop(s.id, !s.is_verified)}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                          {s.is_verified ? 'Unverify' : 'Verify'}
                        </button>
                        {s.status === 'active' ? (
                          <button
                            onClick={() => toggleShopStatus(s.id, 'suspended')}
                            className="inline-flex items-center gap-1 rounded border border-rose-200 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50"
                          >
                            <Ban className="h-3.5 w-3.5" /> Suspend
                          </button>
                        ) : (
                          <button
                            onClick={() => toggleShopStatus(s.id, 'active')}
                            className="inline-flex items-center gap-1 rounded border border-emerald-200 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50"
                          >
                            Activate
                          </button>
                        )}
                        {s.status !== 'active' && (
                          <button
                            onClick={() => deleteShop(s.id, s.name)}
                            className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                          >
                            <Trash2 className="h-3.5 w-3.5" /> Delete
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'subscriptions' && (
          <div className="space-y-4">
            <h1 className="text-xl font-bold text-slate-900">
              Subscriptions &amp; Trial Management
            </h1>
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Shop</th>
                    <th className="px-4 py-3">Plan</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Trial Ends</th>
                    <th className="px-4 py-3">Period End</th>
                    <th className="px-4 py-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {subscriptions.map((sub) => (
                    <tr key={sub.id}>
                      <td className="px-4 py-3 font-semibold text-slate-900">
                        {sub.shop_name}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        ₹{sub.monthly_price_inr}/mo
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge value={sub.status} />
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {new Date(sub.trial_ends_at).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {sub.current_period_end
                          ? new Date(sub.current_period_end).toLocaleDateString()
                          : '—'}
                      </td>
                      <td className="px-4 py-3">
                        <button
                          onClick={() => extendTrial(sub.shop_id)}
                          className="rounded border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                        >
                          Extend Trial
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'orders' && (
          <div className="space-y-6">
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Failed Print Jobs ({ordersData.failedJobs.length})
              </h2>
              <div className="mt-2 overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Order</th>
                      <th className="px-4 py-2.5">Shop</th>
                      <th className="px-4 py-2.5">Printer</th>
                      <th className="px-4 py-2.5">Error</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {ordersData.failedJobs.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                          No failed print jobs recorded.
                        </td>
                      </tr>
                    ) : (
                      ordersData.failedJobs.map((j) => (
                        <tr key={j.id}>
                          <td className="px-4 py-2.5 font-semibold">{j.order_code}</td>
                          <td className="px-4 py-2.5">{j.shop_name}</td>
                          <td className="px-4 py-2.5">{j.printer_name || 'Unassigned'}</td>
                          <td className="px-4 py-2.5 text-rose-700">{j.error_message}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Recent Platform Orders
              </h2>
              <div className="mt-2 overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Order Code</th>
                      <th className="px-4 py-2.5">Shop</th>
                      <th className="px-4 py-2.5">Amount</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Payment</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {ordersData.orders.map((o) => (
                      <tr key={o.id}>
                        <td className="px-4 py-2.5 font-semibold">{o.order_code}</td>
                        <td className="px-4 py-2.5">{o.shop_name}</td>
                        <td className="px-4 py-2.5">₹{Number(o.total_amount).toFixed(2)}</td>
                        <td className="px-4 py-2.5">
                          <StatusBadge value={o.status} />
                        </td>
                        <td className="px-4 py-2.5">
                          {o.payment_method.toUpperCase()} •{' '}
                          <StatusBadge value={o.payment_status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {tab === 'gateway' && (
          <div className="space-y-6">
            <h1 className="text-xl font-bold text-slate-900">
              Payment Gateway Configuration
            </h1>
            {/* Automatic Payment Gateway Configuration & Webhook Status */}
            <div className="rounded-xl border border-blue-200 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Automatic Payment Gateway ({getGatewayLabel(gwForm.provider)})
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Handles Shopkeeper ₹199/mo subscriptions, Customer online orders (GPay, PhonePe, Paytm, UPI, Cards), signed webhooks, and automatic refunds.
                  </p>
                </div>
                <StatusBadge
                  value={
                    paymentsData.gatewayStatus?.mode === 'live'
                      ? 'active'
                      : paymentsData.gatewayStatus?.available
                        ? 'trial'
                        : 'suspended'
                  }
                />
              </div>
              <div className="mt-3 grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs sm:grid-cols-4">
                <div>
                  <span className="text-slate-500">Mode</span>
                  <p className="font-bold uppercase text-slate-900">
                    {paymentsData.gatewayStatus?.mode || 'unconfigured'}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">
                    {paymentsData.gatewayStatus?.provider === 'phonepe'
                      ? 'PhonePe Client ID'
                      : paymentsData.gatewayStatus?.provider === 'paytm'
                        ? 'Paytm MID'
                        : paymentsData.gatewayStatus?.provider === 'razorpay'
                          ? 'Razorpay Key ID'
                          : 'Cashfree App ID'}
                  </span>
                  <p className="font-mono font-semibold text-slate-900">
                    {paymentsData.gatewayStatus?.keyId || 'Not set'}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Webhook Security</span>
                  <p className="font-semibold text-slate-900">
                    {paymentsData.gatewayStatus?.webhookConfigured
                      ? 'Configured'
                      : 'Not set'}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Auto Refund</span>
                  <p className="font-semibold text-slate-900">
                    {paymentsData.gatewayStatus?.available ? 'Enabled' : 'Disabled'}
                  </p>
                </div>
              </div>
              <form onSubmit={saveAdminGateway} className="mt-4 space-y-3 border-t border-slate-200 pt-4">
                <div className="flex flex-wrap items-center gap-5 text-xs font-medium text-slate-800">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={gwForm.isEnabled}
                      onChange={(e) =>
                        setGwForm((f) => ({ ...f, isEnabled: e.target.checked }))
                      }
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                    Enable Platform Cashfree Gateway (Shopkeeper ₹199 Subscriptions &amp; Fallback Orders)
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={gwForm.simulatorEnabled}
                      onChange={(e) =>
                        setGwForm((f) => ({ ...f, simulatorEnabled: e.target.checked }))
                      }
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                    Allow Built-in Test Simulator when Keys Aren&apos;t Set
                  </label>
                </div>

                <div className="grid gap-3 sm:grid-cols-5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Gateway Provider
                    </label>
                    <select
                      value={gwForm.provider}
                      onChange={(e) =>
                        setGwForm((f) => ({
                          ...f,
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
                      value={gwForm.environment}
                      onChange={(e) =>
                        setGwForm((f) => ({
                          ...f,
                          environment: e.target.value as 'sandbox' | 'production',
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
                      {gwForm.provider === 'phonepe'
                        ? 'PhonePe Client ID'
                        : gwForm.provider === 'paytm'
                          ? 'Paytm Merchant ID (MID)'
                          : gwForm.provider === 'razorpay'
                            ? 'Razorpay Key ID'
                            : 'Cashfree App ID'}
                    </label>
                    <input
                      type="text"
                      value={gwForm.keyId}
                      onChange={(e) =>
                        setGwForm((f) => ({ ...f, keyId: e.target.value }))
                      }
                      placeholder={
                        gwForm.provider === 'phonepe'
                          ? 'PhonePe Client ID'
                          : gwForm.provider === 'paytm'
                            ? 'Paytm MID'
                            : gwForm.provider === 'razorpay'
                              ? 'rzp_live_... or rzp_test_...'
                              : 'Cashfree x-client-id'
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      {gwForm.provider === 'phonepe'
                        ? 'PhonePe Client Secret'
                        : gwForm.provider === 'paytm'
                          ? 'Paytm Merchant Key'
                          : gwForm.provider === 'razorpay'
                            ? 'Razorpay Key Secret'
                            : 'Cashfree Secret Key'}{' '}
                      {paymentsData.platformGatewayConfig?.hasKeySecret && (
                        <span className="text-emerald-700">(Saved)</span>
                      )}
                    </label>
                    <input
                      type="password"
                      value={gwForm.keySecret}
                      onChange={(e) =>
                        setGwForm((f) => ({ ...f, keySecret: e.target.value }))
                      }
                      placeholder={
                        paymentsData.platformGatewayConfig?.hasKeySecret
                          ? 'Leave blank to keep existing'
                          : 'Enter Secret Key'
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      {gwForm.provider === 'phonepe'
                        ? 'Webhook Auth (user:pass)'
                        : gwForm.provider === 'paytm'
                          ? 'Webhook Key (Optional)'
                          : 'Webhook Secret'}{' '}
                      {paymentsData.platformGatewayConfig?.hasWebhookSecret && (
                        <span className="text-emerald-700">(Saved)</span>
                      )}
                    </label>
                    <input
                      type="password"
                      value={gwForm.webhookSecret}
                      onChange={(e) =>
                        setGwForm((f) => ({ ...f, webhookSecret: e.target.value }))
                      }
                      placeholder={
                        gwForm.provider === 'phonepe'
                          ? 'username:password'
                          : gwForm.provider === 'paytm'
                            ? 'Defaults to Merchant Key'
                            : 'Optional (defaults to Secret Key)'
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
                    onClick={testAdminGateway}
                    className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Test Connection
                  </button>
                  {paymentsData.platformGatewayConfig?.keyId && (
                    <button
                      type="button"
                      disabled={gwBusy}
                      onClick={clearAdminGatewayKeys}
                      className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                    >
                      Clear Keys
                    </button>
                  )}
                </div>
              </form>
            </div>
          </div>
        )}

        {tab === 'settlements' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-xl font-bold text-slate-900">
                24-Hour Shopkeeper Settlements Queue
              </h1>
              <p className="text-xs text-slate-600">
                Online payments collected via the Platform Gateway on behalf of shopkeepers must be settled to the shop&apos;s UPI / Bank Account within 24 hours.
              </p>
            </div>

            {!settlementsData ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-xs text-amber-900">
                Settlement endpoints are not live on the connected API server yet.
              </div>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <p className="text-xs font-semibold text-slate-500">
                      Pending Payout Total
                    </p>
                    <p className="mt-1 text-2xl font-bold text-blue-700">
                      ₹{Number(settlementsData.summary?.pendingAmountInr || 0).toFixed(2)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {settlementsData.summary?.pendingPaymentsCount || 0} order(s) across{' '}
                      {settlementsData.shopQueues.length} shop(s)
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <p className="text-xs font-semibold text-slate-500">
                      Overdue (&gt;24 Hours)
                    </p>
                    <p
                      className={`mt-1 text-2xl font-bold ${
                        (settlementsData.summary?.overdueCount || 0) > 0
                          ? 'text-rose-600'
                          : 'text-emerald-700'
                      }`}
                    >
                      {settlementsData.summary?.overdueCount || 0}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      24-hour SLA breach count
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <p className="text-xs font-semibold text-slate-500">
                      Due Within 6 Hours
                    </p>
                    <p className="mt-1 text-2xl font-bold text-amber-700">
                      {settlementsData.summary?.dueWithin6HoursCount || 0}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Upcoming SLA deadlines
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <p className="text-xs font-semibold text-slate-500">
                      Total Settled to Shops
                    </p>
                    <p className="mt-1 text-2xl font-bold text-emerald-700">
                      ₹{Number(settlementsData.summary?.totalSettledAmountInr || 0).toFixed(2)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {settlementsData.summary?.totalSettledBatches || 0} payout batch(es)
                    </p>
                  </div>
                </div>

                {settleMsg && (
                  <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">
                    {settleMsg}
                  </p>
                )}
                {settleErr && (
                  <p className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-800">
                    {settleErr}
                  </p>
                )}

                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <h2 className="text-base font-bold text-slate-900">
                    Shops Awaiting 24h Settlement ({settlementsData.shopQueues.length})
                  </h2>
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500">
                        <tr>
                          <th className="px-3 py-2.5">Shop</th>
                          <th className="px-3 py-2.5">Payout UPI / Bank Account</th>
                          <th className="px-3 py-2.5">Orders</th>
                          <th className="px-3 py-2.5">Amount Due</th>
                          <th className="px-3 py-2.5">24h Deadline</th>
                          <th className="px-3 py-2.5">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {settlementsData.shopQueues.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                              Zero pending settlements! All platform-collected shop payouts are up to date.
                            </td>
                          </tr>
                        ) : (
                          settlementsData.shopQueues.map((q) => {
                            const dueMs = q.earliest_due_at
                              ? new Date(q.earliest_due_at).getTime() - Date.now()
                              : null;
                            const isOverdue = q.overdue_count > 0 || (dueMs !== null && dueMs <= 0);
                            return (
                              <React.Fragment key={q.shop_id}>
                                <tr>
                                  <td className="px-3 py-2.5">
                                    <p className="font-bold text-slate-900">{q.shop_name}</p>
                                    <p className="text-[11px] text-slate-500">
                                      /shop/{q.shop_slug} • {q.contact_phone}
                                    </p>
                                  </td>
                                  <td className="px-3 py-2.5">
                                    <p className="font-mono font-semibold text-slate-900">
                                      {q.payout_upi_id || q.upi_id || 'No UPI ID saved'}
                                    </p>
                                    {q.payout_bank_account && (
                                      <p className="font-mono text-[10px] text-slate-500">
                                        A/C: {q.payout_bank_account} • {q.payout_bank_ifsc || 'No IFSC'}
                                      </p>
                                    )}
                                  </td>
                                  <td className="px-3 py-2.5 font-semibold">{q.pending_count}</td>
                                  <td className="px-3 py-2.5 text-sm font-extrabold text-blue-700">
                                    ₹{Number(q.pending_amount_inr).toFixed(2)}
                                  </td>
                                  <td className="px-3 py-2.5">
                                    <span
                                      className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                        isOverdue
                                          ? 'bg-rose-100 text-rose-700'
                                          : 'bg-amber-50 text-amber-800'
                                      }`}
                                    >
                                      {q.earliest_due_at
                                        ? isOverdue
                                          ? `OVERDUE (${new Date(q.earliest_due_at).toLocaleString()})`
                                          : `Due ${new Date(q.earliest_due_at).toLocaleString()}`
                                        : 'Within 24h'}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2.5">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSettleShopId(
                                          settleShopId === q.shop_id ? null : q.shop_id,
                                        );
                                        setSettleForm({
                                          payoutMethod:
                                            q.payout_upi_id || q.upi_id
                                              ? 'upi'
                                              : q.payout_bank_account
                                                ? 'bank_transfer'
                                                : 'manual',
                                          payoutReference: '',
                                          notes: '',
                                        });
                                      }}
                                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                                    >
                                      {settleShopId === q.shop_id ? 'Close' : 'Mark Settled (UTR)'}
                                    </button>
                                  </td>
                                </tr>
                                {settleShopId === q.shop_id && (
                                  <tr className="bg-emerald-50/50">
                                    <td colSpan={6} className="px-4 py-3">
                                      <form
                                        onSubmit={submitShopSettlement}
                                        className="grid gap-3 sm:grid-cols-4 items-end"
                                      >
                                        <div>
                                          <label className="block text-[11px] font-semibold text-slate-700">
                                            Payout Method
                                          </label>
                                          <select
                                            value={settleForm.payoutMethod}
                                            onChange={(e) =>
                                              setSettleForm((f) => ({
                                                ...f,
                                                payoutMethod: e.target.value as
                                                  | 'upi'
                                                  | 'bank_transfer'
                                                  | 'cashfree_payout'
                                                  | 'manual',
                                              }))
                                            }
                                            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                                          >
                                            <option value="upi">UPI Transfer</option>
                                            <option value="bank_transfer">Bank IMPS / NEFT</option>
                                            <option value="cashfree_payout">Gateway Payout</option>
                                            <option value="manual">Manual Counter Settlement</option>
                                          </select>
                                        </div>
                                        <div>
                                          <label className="block text-[11px] font-semibold text-slate-700">
                                            UTR / Payout Reference *
                                          </label>
                                          <input
                                            type="text"
                                            required
                                            minLength={3}
                                            value={settleForm.payoutReference}
                                            onChange={(e) =>
                                              setSettleForm((f) => ({
                                                ...f,
                                                payoutReference: e.target.value,
                                              }))
                                            }
                                            placeholder="e.g. UTR4321987654"
                                            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                                          />
                                        </div>
                                        <div>
                                          <label className="block text-[11px] font-semibold text-slate-700">
                                            Note (Optional)
                                          </label>
                                          <input
                                            type="text"
                                            value={settleForm.notes}
                                            onChange={(e) =>
                                              setSettleForm((f) => ({
                                                ...f,
                                                notes: e.target.value,
                                              }))
                                            }
                                            placeholder="24h batch settlement"
                                            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                                          />
                                        </div>
                                        <button
                                          type="submit"
                                          disabled={settleBusy}
                                          className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                                        >
                                          {settleBusy
                                            ? 'Settling...'
                                            : `Confirm Settle ₹${Number(q.pending_amount_inr).toFixed(2)}`}
                                        </button>
                                      </form>
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <h2 className="text-base font-bold text-slate-900">
                    Recent Completed Settlement Batches ({settlementsData.settlementHistory.length})
                  </h2>
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500">
                        <tr>
                          <th className="px-3 py-2">Batch Code</th>
                          <th className="px-3 py-2">Shop</th>
                          <th className="px-3 py-2">Orders</th>
                          <th className="px-3 py-2">Payout</th>
                          <th className="px-3 py-2">Destination</th>
                          <th className="px-3 py-2">UTR / Reference</th>
                          <th className="px-3 py-2">Settled At</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {settlementsData.settlementHistory.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="px-3 py-6 text-center text-slate-500">
                              No settlement batches recorded yet.
                            </td>
                          </tr>
                        ) : (
                          settlementsData.settlementHistory.map((h) => (
                            <tr key={h.id}>
                              <td className="px-3 py-2 font-mono font-bold">{h.settlement_code}</td>
                              <td className="px-3 py-2 font-semibold">{h.shop_name}</td>
                              <td className="px-3 py-2">{h.payment_count}</td>
                              <td className="px-3 py-2 font-bold text-emerald-700">
                                ₹{Number(h.net_payout_amount).toFixed(2)}
                              </td>
                              <td className="px-3 py-2">{h.payout_destination}</td>
                              <td className="px-3 py-2 font-mono">{h.payout_reference}</td>
                              <td className="px-3 py-2">
                                {new Date(h.settled_at).toLocaleString()}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {tab === 'payments' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/70 p-4">
              <div>
                <p className="text-sm font-bold text-slate-900">
                  Cashfree Payment Gateway: <span className="uppercase">{paymentsData.gatewayStatus?.mode || 'unconfigured'}</span>
                </p>
                <p className="text-xs text-slate-600">
                  Configure Cashfree App ID, Secret Key, or Built-in Test Simulator in Payment Gateway settings.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTab('gateway')}
                className="rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                Configure Cashfree Gateway →
              </button>
            </div>

            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Shop Subscription Payments (₹199/mo)
              </h2>
              <div className="mt-2 overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Shop</th>
                      <th className="px-4 py-2.5">Amount</th>
                      <th className="px-4 py-2.5">Gateway</th>
                      <th className="px-4 py-2.5">Reference / Payment ID</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Paid At</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {paymentsData.subscriptionPayments.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                          No subscription payments yet (shops are on 15-day free trial).
                        </td>
                      </tr>
                    ) : (
                      paymentsData.subscriptionPayments.map((sp) => (
                        <tr key={sp.id}>
                          <td className="px-4 py-2.5 font-semibold">{sp.shop_name}</td>
                          <td className="px-4 py-2.5">₹{sp.amount_inr}</td>
                          <td className="px-4 py-2.5 uppercase">{sp.provider_name || 'manual'}</td>
                          <td className="px-4 py-2.5 font-mono text-[11px]">{sp.payment_reference}</td>
                          <td className="px-4 py-2.5"><StatusBadge value={sp.status} /></td>
                          <td className="px-4 py-2.5">{new Date(sp.paid_at).toLocaleString()}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Customer Printing Payments
              </h2>
              <div className="mt-2 overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Order</th>
                      <th className="px-4 py-2.5">Shop</th>
                      <th className="px-4 py-2.5">Amount</th>
                      <th className="px-4 py-2.5">Method / Gateway</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {paymentsData.customerPayments.map((cp) => (
                      <tr key={cp.id}>
                        <td className="px-4 py-2.5 font-semibold">{cp.order_code}</td>
                        <td className="px-4 py-2.5">{cp.shop_name}</td>
                        <td className="px-4 py-2.5">₹{cp.amount}</td>
                        <td className="px-4 py-2.5">
                          <span className="uppercase font-semibold">{cp.payment_method}</span>
                          {cp.gateway_payment_id && (
                            <p className="font-mono text-[10px] text-slate-500">
                              {cp.gateway_payment_id}
                            </p>
                          )}
                          {cp.gateway_refund_id && (
                            <p className="font-mono text-[10px] text-purple-700">
                              Refund: {cp.gateway_refund_id}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-2.5"><StatusBadge value={cp.verification_status} /></td>
                        <td className="px-4 py-2.5">
                          {((['razorpay', 'cashfree', 'phonepe', 'paytm'].includes(cp.payment_method) &&
                            cp.verification_status === 'verified') ||
                            cp.verification_status === 'refund_pending') && (
                            <button
                              type="button"
                              onClick={() => triggerAdminRefund(cp.order_id, cp.order_code)}
                              className="rounded border border-purple-200 bg-purple-50 px-2.5 py-1 text-[11px] font-semibold text-purple-700 hover:bg-purple-100"
                            >
                              {['razorpay', 'cashfree', 'phonepe', 'paytm'].includes(cp.payment_method)
                                ? 'Auto Refund'
                                : 'Mark Refunded'}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {tab === 'complaints' && (
          <div className="space-y-4">
            <h1 className="text-xl font-bold text-slate-900">
              Customer Complaints &amp; Payment Disputes
            </h1>
            <div className="space-y-3">
              {complaints.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                  No complaints or disputes reported.
                </div>
              ) : (
                complaints.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-slate-900">
                          {c.order_code || 'General'} — {c.shop_name}
                        </span>
                        <span className="ml-2 text-xs text-slate-500">
                          ({c.category})
                        </span>
                      </div>
                      <StatusBadge value={c.status} />
                    </div>
                    <p className="mt-2 text-sm text-slate-700">{c.description}</p>
                    {c.admin_notes && (
                      <p className="mt-1 text-xs text-blue-700">
                        Admin Note: {c.admin_notes}
                      </p>
                    )}
                    <div className="mt-3 flex gap-2">
                      <button
                        onClick={() => updateComplaint(c.id, 'investigating')}
                        className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-50"
                      >
                        Mark Investigating
                      </button>
                      <button
                        onClick={() => updateComplaint(c.id, 'resolved')}
                        className="rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                      >
                        Resolve
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
