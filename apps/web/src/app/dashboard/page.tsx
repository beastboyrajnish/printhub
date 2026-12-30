'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { io } from 'socket.io-client';
import {
  LayoutDashboard,
  Inbox,
  Printer,
  AlertOctagon,
  ListOrdered,
  IndianRupee,
  QrCode,
  Store,
  CreditCard,
  BarChart3,
  Bell,
  Settings,
  Play,
  Pause,
  OctagonAlert,
  LogOut,
  Volume2,
  VolumeX,
  ExternalLink,
  Trash2,
  Sparkles,
} from 'lucide-react';
import { ApiError, apiFetch, API_URL, clearStoredAuth, getStoredAuth } from '@/lib/api';
import { BrandLogo } from '@/components/BrandLogo';
import { StatusBadge } from '@/components/StatusBadge';
import { OrderDetailModal } from '@/components/dashboard/OrderDetailModal';
import {
  PrinterManagementPanel,
  PrintQueuePanel,
} from '@/components/dashboard/PrinterPanels';
import {
  MerchantSettlementsPanel,
  PricingSettingsPanel,
  SubscriptionPanel,
  UpiAndProfilePanel,
} from '@/components/dashboard/SettingsPanels';
import { ShopQrThemeStudio } from '@/components/dashboard/ShopQrThemeStudio';

type DashboardView =
  | 'overview'
  | 'new_orders'
  | 'active_orders'
  | 'failed_orders'
  | 'printers'
  | 'print_queue'
  | 'pricing'
  | 'upi_qr'
  | 'settlements'
  | 'qr_poster'
  | 'profile'
  | 'subscription'
  | 'reports'
  | 'notifications'
  | 'account';

function playAlertChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(1174, ctx.currentTime + 0.1);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.35);
  } catch {
    // Audio playback blocked before user gesture
  }
}

export default function ShopkeeperDashboardPage() {
  const router = useRouter();
  const [auth, setAuth] = useState<ReturnType<typeof getStoredAuth>>(null);
  const [view, setView] = useState<DashboardView>('overview');

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [state, setState] = useState<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [orders, setOrders] = useState<any[]>([]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [printers, setPrinters] = useState<any[]>([]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [queue, setQueue] = useState<any[]>([]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [notifications, setNotifications] = useState<any[]>([]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [reports, setReports] = useState<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [staffList, setStaffList] = useState<any[]>([]);
  const [staffForm, setStaffForm] = useState({
    fullName: '',
    email: '',
    password: '',
  });
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [notifPermission, setNotifPermission] = useState<
    NotificationPermission | 'unsupported'
  >('unsupported');
  const [popupBusy, setPopupBusy] = useState(false);
  const [popupError, setPopupError] = useState<string | null>(null);
  const [connectionWarning, setConnectionWarning] = useState<string | null>(null);
  const [actedOrderIds, setActedOrderIds] = useState<string[]>([]);
  const seenPendingIdsRef = useRef<Set<string>>(new Set());
  const lastOsNotifiedOrderIdRef = useRef<string | null>(null);
  const swRegRef = useRef<ServiceWorkerRegistration | null>(null);
  const soundEnabledRef = useRef(true);
  const loadInFlightRef = useRef(false);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  async function loadAll(token: string, role: string) {
    if (loadInFlightRef.current) return;
    loadInFlightRef.current = true;
    try {
      const [meState, ordList, prnList, qList, notifList, rep] =
        await Promise.all([
          apiFetch('/shops/me', { token }),
          apiFetch<unknown[]>('/orders', { token }),
          apiFetch<unknown[]>('/printers', { token }),
          apiFetch<unknown[]>('/printers/queue', { token }),
          apiFetch<unknown[]>('/notifications', { token }),
          apiFetch('/shops/me/reports', { token }),
        ]);
      setConnectionWarning(null);
      setState(meState);
      setSoundEnabled(
        Boolean((meState as { shop: { sound_alerts_enabled: boolean } }).shop?.sound_alerts_enabled ?? true),
      );
      // Play alert chime once when a brand-new incoming pending order is detected
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const incomingPending = (ordList as any[]).filter((o) =>
        ['pending', 'payment_pending', 'awaiting_payment_verification'].includes(
          o.status,
        ),
      );
      const hasUnseen = incomingPending.some(
        (o) => !seenPendingIdsRef.current.has(o.id),
      );
      if (seenPendingIdsRef.current.size > 0 && hasUnseen && soundEnabledRef.current) {
        playAlertChime();
      }
      incomingPending.forEach((o) => seenPendingIdsRef.current.add(o.id));
      setOrders(ordList);
      setPrinters(prnList);
      setQueue(qList);
      setNotifications(notifList);
      setReports(rep);

      if (role === 'shopkeeper') {
        const st = await apiFetch<unknown[]>('/auth/staff', { token });
        setStaffList(st);
      }
    } catch (err) {
      // Only force logout when backend genuinely rejects credentials (HTTP 401);
      // transient network drops or server cold starts should keep the session intact.
      if (err instanceof ApiError && err.status === 401) {
        clearStoredAuth();
        router.push('/login');
        return;
      }
      setConnectionWarning(
        'Server connection temporarily interrupted — staying signed in and retrying automatically.',
      );
    } finally {
      loadInFlightRef.current = false;
    }
  }

  useEffect(() => {
    const stored = getStoredAuth();
    if (!stored || !['shopkeeper', 'staff'].includes(stored.user.role)) {
      router.push('/login');
      return;
    }
    setAuth(stored);
    loadAll(stored.accessToken, stored.user.role);

    const pollTimer = setInterval(() => {
      loadAll(stored.accessToken, stored.user.role);
    }, 5000);

    if (typeof Notification !== 'undefined') {
      setNotifPermission(Notification.permission);
    }

    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'ORDER_ACTION_DONE' && event.data?.orderId) {
        setActedOrderIds((prev) =>
          prev.includes(event.data.orderId) ? prev : [...prev, event.data.orderId],
        );
        loadAll(stored.accessToken, stored.user.role);
      }
    };

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/sw.js')
        .then((reg) => {
          swRegRef.current = reg;
        })
        .catch(() => null);
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }

    const socket = io(`${API_URL}/realtime`, { transports: ['websocket'] });
    socket.on('connect', () => {
      socket.emit('join_shop', { token: stored.accessToken });
    });

    const onNewOrder = () => {
      loadAll(stored.accessToken, stored.user.role);
    };

    const onRefreshOnly = () => {
      loadAll(stored.accessToken, stored.user.role);
    };

    socket.on('order.created', onNewOrder);
    socket.on('order.updated', onRefreshOnly);
    socket.on('print_job.updated', onRefreshOnly);
    socket.on('printer.unavailable', onRefreshOnly);
    socket.on('printing_control.updated', onRefreshOnly);

    return () => {
      clearInterval(pollTimer);
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
      socket.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function requestWindowsNotifications() {
    if (typeof Notification === 'undefined') return;
    const perm = await Notification.requestPermission();
    setNotifPermission(perm);
    if (perm === 'granted') {
      lastOsNotifiedOrderIdRef.current = null;
    }
  }

  useEffect(() => {
    if (!auth) return;
    const pendingList = orders.filter((o) =>
      ['pending', 'payment_pending', 'awaiting_payment_verification'].includes(
        o.status,
      ),
    );
    const popupKey = (o: { id: string; payment_status?: string }) =>
      `${o.id}:${o.payment_status || 'unpaid'}`;
    const activeOrder =
      pendingList.find((o) => !actedOrderIds.includes(popupKey(o))) || null;

    if (!activeOrder) {
      lastOsNotifiedOrderIdRef.current = null;
      if (swRegRef.current) {
        swRegRef.current
          .getNotifications({ tag: 'printhub-pending-order' })
          .then((list) => list.forEach((n) => n.close()))
          .catch(() => null);
      }
      return;
    }

    if (
      typeof Notification === 'undefined' ||
      Notification.permission !== 'granted' ||
      lastOsNotifiedOrderIdRef.current === activeOrder.id
    ) {
      return;
    }

    lastOsNotifiedOrderIdRef.current = activeOrder.id;
    const summary = `${activeOrder.items?.[0]?.displayName || 'Print Order'} • ₹${Number(activeOrder.total_amount).toFixed(2)}`;
    const resolvedApiUrl = API_URL.startsWith('http')
      ? API_URL
      : `${window.location.origin}${API_URL}`;

    if (swRegRef.current?.showNotification) {
      swRegRef.current
        .showNotification(`ORDER ID: ${activeOrder.order_code}`, {
          body: summary,
          tag: 'printhub-pending-order',
          renotify: true,
          requireInteraction: true,
          actions: [
            { action: 'accept', title: 'Accept' },
            { action: 'reject', title: 'Reject' },
          ],
          data: {
            orderId: activeOrder.id,
            orderCode: activeOrder.order_code,
            apiBaseUrl: resolvedApiUrl,
            token: auth.accessToken,
          },
        } as NotificationOptions)
        .catch(() => {
          new Notification(`ORDER ID: ${activeOrder.order_code}`, {
            body: summary,
            tag: 'printhub-pending-order',
          });
        });
    } else {
      new Notification(`ORDER ID: ${activeOrder.order_code}`, {
        body: summary,
        tag: 'printhub-pending-order',
      });
    }
  }, [orders, actedOrderIds, auth]);

  async function handlePopupDecision(
    orderId: string,
    decision: 'accept' | 'reject',
  ) {
    if (!auth) return;
    setPopupBusy(true);
    setPopupError(null);
    try {
      const targetOrder = orders.find((o) => o.id === orderId);
      if (decision === 'accept') {
        if (
          targetOrder?.payment_method === 'upi' &&
          targetOrder?.payment_status !== 'verified'
        ) {
          await apiFetch(`/payments/${orderId}/verify`, {
            method: 'POST',
            token: auth.accessToken,
            body: JSON.stringify({ decision: 'verified' }),
          });
        } else {
          await apiFetch(`/orders/${orderId}/accept`, {
            method: 'POST',
            token: auth.accessToken,
            body: JSON.stringify({}),
          });
        }
      } else {
        await apiFetch(`/orders/${orderId}/reject`, {
          method: 'POST',
          token: auth.accessToken,
          body: JSON.stringify({ reason: 'Rejected by shopkeeper' }),
        });
      }
      setActedOrderIds((prev) => [
        ...prev,
        `${orderId}:${targetOrder?.payment_status || 'unpaid'}`,
      ]);
      await loadAll(auth.accessToken, auth.user.role);
    } catch (err) {
      setPopupError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setPopupBusy(false);
    }
  }

  async function setControlState(
    nextState: 'running' | 'paused' | 'emergency_stopped',
  ) {
    if (!auth) return;
    if (
      nextState === 'emergency_stopped' &&
      !confirm(
        'Trigger EMERGENCY STOP? This immediately blocks all pending Print Hub job dispatches.',
      )
    ) {
      return;
    }
    await apiFetch('/printers/controls', {
      method: 'POST',
      token: auth.accessToken,
      body: JSON.stringify({ state: nextState }),
    });
    loadAll(auth.accessToken, auth.user.role);
  }

  async function createStaff(e: React.FormEvent) {
    e.preventDefault();
    if (!auth) return;
    await apiFetch('/auth/staff', {
      method: 'POST',
      token: auth.accessToken,
      body: JSON.stringify(staffForm),
    });
    setStaffForm({ fullName: '', email: '', password: '' });
    loadAll(auth.accessToken, auth.user.role);
  }

  if (!state || !auth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-600">
        Loading Shopkeeper Dashboard...
      </div>
    );
  }

  const { shop, pricing, subscription, overview, devices } = state;
  const controlState: 'running' | 'paused' | 'emergency_stopped' =
    shop.printing_control_state;
  const unreadCount = notifications.filter((n) => !n.read_at).length;

  const newOrders = orders.filter((o) =>
    ['pending', 'payment_pending', 'awaiting_payment_verification'].includes(
      o.status,
    ),
  );
  const activeOrders = orders.filter((o) =>
    ['accepted', 'queued', 'printing'].includes(o.status),
  );
  const failedOrders = orders.filter((o) =>
    ['print_failed', 'rejected', 'cancelled', 'refund_pending', 'expired'].includes(
      o.status,
    ),
  );

  const nav: Array<{
    id: DashboardView;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="h-4 w-4" /> },
    { id: 'new_orders', label: 'New Orders', icon: <Inbox className="h-4 w-4" />, badge: newOrders.length },
    { id: 'active_orders', label: 'Active Orders', icon: <Printer className="h-4 w-4" />, badge: activeOrders.length },
    { id: 'failed_orders', label: 'Failed Orders', icon: <AlertOctagon className="h-4 w-4" />, badge: failedOrders.length },
    { id: 'printers', label: 'Printer Management', icon: <Printer className="h-4 w-4" /> },
    { id: 'print_queue', label: 'Print Queue', icon: <ListOrdered className="h-4 w-4" /> },
    { id: 'pricing', label: 'Pricing Settings', icon: <IndianRupee className="h-4 w-4" /> },
    { id: 'upi_qr', label: 'Payments & UPI QR', icon: <QrCode className="h-4 w-4" /> },
    { id: 'settlements', label: 'Online 24h Payouts', icon: <CreditCard className="h-4 w-4" /> },
    { id: 'qr_poster', label: 'Unique QR Theme Studio', icon: <Sparkles className="h-4 w-4" /> },
    { id: 'profile', label: 'Shop Profile & Branding', icon: <Store className="h-4 w-4" /> },
    { id: 'subscription', label: 'Subscription', icon: <CreditCard className="h-4 w-4" /> },
    { id: 'reports', label: 'Reports', icon: <BarChart3 className="h-4 w-4" /> },
    { id: 'notifications', label: 'Notifications', icon: <Bell className="h-4 w-4" />, badge: unreadCount },
    { id: 'account', label: 'Account Settings', icon: <Settings className="h-4 w-4" /> },
  ];

  async function deleteOrderItem(orderId: string, orderCode: string) {
    if (!auth) return;
    if (!confirm(`Delete order ${orderCode} and remove any remaining files?`)) {
      return;
    }
    await apiFetch(`/orders/${orderId}`, {
      method: 'DELETE',
      token: auth.accessToken,
    });
    loadAll(auth.accessToken, auth.user.role);
  }

  async function clearOrderBucket(
    bucket: 'active_completed' | 'active' | 'failed',
    label: string,
  ) {
    if (!auth) return;
    if (!confirm(`Clear ${label}? Any remaining customer files will also be permanently deleted.`)) {
      return;
    }
    await apiFetch('/orders/clear', {
      method: 'POST',
      token: auth.accessToken,
      body: JSON.stringify({ bucket }),
    });
    loadAll(auth.accessToken, auth.user.role);
  }

  function renderOrderTable(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    list: any[],
    emptyText: string,
    allowDelete = false,
    allowDecision = false,
    allowMarkPrinted = false,
  ) {
    return (
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500">
            <tr>
              <th className="px-4 py-3">Order ID</th>
              <th className="px-4 py-3">Document &amp; Preferences</th>
              <th className="px-4 py-3">Price</th>
              <th className="px-4 py-3">Payment</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {list.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                  {emptyText}
                </td>
              </tr>
            ) : (
              list.map((o) => (
                <tr key={o.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <p className="font-bold text-slate-900">{o.order_code}</p>
                    <p className="text-[11px] text-slate-500">
                      {o.customer_label} •{' '}
                      {new Date(o.created_at).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    {(o.items || []).map((it: { id: string; displayName: string; copies: number; paperSize: string; colorMode: string; duplex: string }) => (
                      <div key={it.id}>
                        <p className="font-semibold text-slate-800">
                          {it.displayName}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {it.copies}× {it.paperSize} •{' '}
                          {it.colorMode.toUpperCase()} • {it.duplex}
                        </p>
                      </div>
                    ))}
                  </td>
                  <td className="px-4 py-3 font-bold text-slate-900">
                    ₹{Number(o.total_amount).toFixed(2)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold uppercase text-slate-700">
                        {o.payment_method}
                      </span>
                      {o.payment_method === 'upi' && (
                        <StatusBadge value={o.payment_status} />
                      )}
                    </div>
                    {o.customer_reference && (
                      <p className="mt-0.5 text-[10px] font-medium text-blue-700">
                        Ref: {o.customer_reference}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge value={o.status} />
                    {typeof o.active_files_count === 'number' &&
                      o.active_files_count === 0 && (
                        <p className="mt-1 text-[10px] font-medium text-emerald-700">
                          Files Deleted
                        </p>
                      )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {allowDecision && (
                        <>
                          <button
                            type="button"
                            disabled={popupBusy}
                            onClick={() => handlePopupDecision(o.id, 'accept')}
                            className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                          >
                            {o.payment_method === 'upi' &&
                            o.payment_status !== 'verified'
                              ? 'Verify Paid & Print'
                              : 'Accept'}
                          </button>
                          <button
                            type="button"
                            disabled={popupBusy}
                            onClick={() => handlePopupDecision(o.id, 'reject')}
                            className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                          >
                            Reject
                          </button>
                        </>
                      )}
                      {allowMarkPrinted && (
                        <button
                          type="button"
                          onClick={async () => {
                            if (!auth) return;
                            await apiFetch(`/orders/${o.id}/mark-printed`, {
                              method: 'POST',
                              token: auth.accessToken,
                            });
                            loadAll(auth.accessToken, auth.user.role);
                          }}
                          className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                        >
                          Mark Printed
                        </button>
                      )}
                      <button
                        onClick={() => setSelectedOrderId(o.id)}
                        className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                      >
                        Open Details
                      </button>
                      {allowDelete && (
                        <button
                          type="button"
                          onClick={() => deleteOrderItem(o.id, o.order_code)}
                          title="Delete order"
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Delete
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    );
  }

  async function acceptAllPending() {
    if (!auth || newOrders.length === 0) return;
    setPopupBusy(true);
    setPopupError(null);
    try {
      for (const o of newOrders) {
        if (o.payment_method === 'upi' && o.payment_status !== 'verified') {
          await apiFetch(`/payments/${o.id}/verify`, {
            method: 'POST',
            token: auth.accessToken,
            body: JSON.stringify({ decision: 'verified' }),
          });
        } else {
          await apiFetch(`/orders/${o.id}/accept`, {
            method: 'POST',
            token: auth.accessToken,
            body: JSON.stringify({}),
          });
        }
      }
      setActedOrderIds((prev) => [
        ...prev,
        ...newOrders.map((o) => `${o.id}:${o.payment_status || 'unpaid'}`),
      ]);
      await loadAll(auth.accessToken, auth.user.role);
    } catch (err) {
      setPopupError(err instanceof Error ? err.message : 'Batch accept failed.');
    } finally {
      setPopupBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen bg-slate-50">
      {/* Compact Left Sidebar (All Views) */}
      <aside className="flex w-56 shrink-0 flex-col border-r border-slate-200 bg-white">
        <div className="border-b border-slate-200 p-4">
          <BrandLogo size="sm" subtitle={shop.name} />
          <Link
            href={`/shop/${shop.slug}`}
            target="_blank"
            className="mt-2.5 inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline"
          >
            Open Customer QR Page <ExternalLink className="h-3 w-3" />
          </Link>
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto p-3">
          {nav.map((item) => (
            <button
              key={item.id}
              onClick={() => setView(item.id)}
              className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs font-medium transition ${
                view === item.id
                  ? 'bg-blue-50 font-semibold text-blue-700'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span className="flex items-center gap-2.5">
                {item.icon}
                {item.label}
              </span>
              {typeof item.badge === 'number' && item.badge > 0 && (
                <span className="rounded-full bg-blue-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                  {item.badge}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="border-t border-slate-200 p-3">
          <p className="truncate px-2 text-xs font-semibold text-slate-800">
            {auth.user.fullName}
          </p>
          <p className="truncate px-2 text-[11px] uppercase text-slate-500">
            {auth.user.role}
          </p>
          <button
            onClick={() => {
              clearStoredAuth();
              router.push('/login');
            }}
            className="mt-2 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
          >
            <LogOut className="h-3.5 w-3.5" /> Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex flex-1 flex-col">
        {/* Prominent Persistent Printing Controls Bar */}
        <header className="sticky top-0 z-20 border-b border-slate-200 bg-white px-6 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
                Print Hub Controls:
              </span>
              <StatusBadge value={controlState} />
              {controlState !== 'running' && (
                <span className="text-xs text-amber-800">
                  New Print Hub dispatches are halted; active hardware finishes its current page unless stopped on the physical printer.
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => setControlState('running')}
                disabled={controlState === 'running'}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
              >
                <Play className="h-3.5 w-3.5" /> Start Print Hub Printing
              </button>
              <button
                onClick={() => setControlState('paused')}
                disabled={controlState === 'paused'}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-40"
              >
                <Pause className="h-3.5 w-3.5" /> Pause Printing
              </button>
              <button
                onClick={() => setControlState('emergency_stopped')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
              >
                <OctagonAlert className="h-3.5 w-3.5" /> Emergency Stop
              </button>
              {notifPermission === 'default' && (
                <button
                  onClick={requestWindowsNotifications}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                >
                  <Bell className="h-3.5 w-3.5" /> Enable Windows Popup Alerts
                </button>
              )}
              <button
                onClick={() => {
                  setSoundEnabled((v) => !v);
                  if (
                    typeof Notification !== 'undefined' &&
                    Notification.permission === 'default'
                  ) {
                    requestWindowsNotifications();
                  }
                }}
                title="Toggle sound & desktop notifications"
                className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
              >
                {soundEnabled ? (
                  <Volume2 className="h-4 w-4 text-blue-600" />
                ) : (
                  <VolumeX className="h-4 w-4 text-slate-400" />
                )}
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 p-6">
          {connectionWarning && (
            <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900">
              {connectionWarning}
            </div>
          )}
          {overview && overview.agentOnline === false && activeOrders.length > 0 && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900">
              <div>
                <strong>Windows Local Agent is Offline</strong>
                {overview.lastHeartbeatAt
                  ? ` (last seen ${new Date(overview.lastHeartbeatAt).toLocaleString()})`
                  : ' (no Windows PC paired yet)'}
                . {activeOrders.length} active print job(s) cannot auto-print until Print Hub Local Agent is open and Connected on your Windows PC — or open <strong>Active Orders → Open Details</strong> to download &amp; print manually.
              </div>
              <button
                type="button"
                onClick={() => setView('printers')}
                className="rounded-lg border border-rose-300 bg-white px-3 py-1 font-semibold text-rose-800 hover:bg-rose-100"
              >
                Check Local Agent
              </button>
            </div>
          )}
          {view === 'overview' && (
            <div className="space-y-5">
              {/* Compact 4-Metric Strip */}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Today&apos;s Orders
                  </p>
                  <div className="mt-1 flex items-baseline justify-between">
                    <p className="text-xl font-bold text-slate-900">
                      {overview.todayOrders}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {newOrders.length} pending • {activeOrders.length} active
                    </p>
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Completed &amp; Revenue
                  </p>
                  <div className="mt-1 flex items-baseline justify-between">
                    <p className="text-xl font-bold text-slate-900">
                      ₹{overview.todayRevenue.toFixed(0)}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {overview.completedOrders} printed
                    </p>
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Printers
                  </p>
                  <div className="mt-1 flex items-baseline justify-between">
                    <p className="text-xl font-bold text-slate-900">
                      {overview.printersOnline} / {overview.printersTotal} Online
                    </p>
                    <p className="text-[11px] capitalize text-slate-500">
                      {controlState}
                    </p>
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Subscription
                  </p>
                  <div className="mt-1 flex items-center justify-between">
                    <StatusBadge value={subscription?.status || 'trial'} />
                    <p className="text-[11px] text-slate-500">
                      {subscription
                        ? new Date(
                            subscription.current_period_end ||
                              subscription.trial_ends_at,
                          ).toLocaleDateString()
                        : '—'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Split Counter Workspace: Incoming Orders (Left) + Live Printing Queue (Right) */}
              <div className="grid gap-5 xl:grid-cols-12">
                <section className="space-y-3 xl:col-span-7">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-slate-900">
                      Incoming Requests ({newOrders.length})
                    </h2>
                    {newOrders.length > 1 && (
                      <button
                        type="button"
                        disabled={popupBusy}
                        onClick={acceptAllPending}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        Accept All ({newOrders.length})
                      </button>
                    )}
                  </div>
                  <div className="max-h-[62vh] space-y-2.5 overflow-y-auto pr-1">
                    {newOrders.length === 0 ? (
                      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
                        No pending orders right now. Share your Shop QR code with walk-in customers!
                      </div>
                    ) : (
                      newOrders.map((o) => (
                        <div
                          key={o.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm hover:border-blue-200"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-extrabold text-slate-950">
                                {o.order_code}
                              </span>
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-700">
                                {o.payment_method}
                              </span>
                              {o.payment_method === 'upi' && (
                                <StatusBadge value={o.payment_status} />
                              )}
                              <span className="text-xs font-bold text-blue-700">
                                ₹{Number(o.total_amount).toFixed(2)}
                              </span>
                              <span className="text-[11px] text-slate-400">
                                {new Date(o.created_at).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                  second: '2-digit',
                                })}
                              </span>
                            </div>
                            <p className="mt-1 truncate text-xs text-slate-700">
                              {o.customer_label} •{' '}
                              {(o.items || [])
                                .map(
                                  (it: {
                                    displayName: string;
                                    copies: number;
                                    colorMode: string;
                                    paperSize: string;
                                  }) =>
                                    `${it.displayName} (${it.copies}× ${it.paperSize} ${it.colorMode.toUpperCase()})`,
                                )
                                .join(', ')}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              disabled={popupBusy}
                              onClick={() => handlePopupDecision(o.id, 'accept')}
                              className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                            >
                              {o.payment_method === 'upi' &&
                              o.payment_status !== 'verified'
                                ? 'Verify Paid & Print'
                                : 'Accept'}
                            </button>
                            <button
                              type="button"
                              disabled={popupBusy}
                              onClick={() => handlePopupDecision(o.id, 'reject')}
                              className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                            >
                              Reject
                            </button>
                            <button
                              type="button"
                              onClick={() => setSelectedOrderId(o.id)}
                              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                            >
                              Details
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </section>

                <section className="space-y-3 xl:col-span-5">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-bold text-slate-900">
                      Live Active &amp; Print Queue ({activeOrders.length})
                    </h2>
                    {activeOrders.length > 0 && (
                      <button
                        type="button"
                        onClick={() => clearOrderBucket('active', 'all active orders')}
                        className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                      >
                        Clear Queue
                      </button>
                    )}
                  </div>
                  <div className="max-h-[62vh] space-y-2.5 overflow-y-auto pr-1">
                    {activeOrders.length === 0 ? (
                      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
                        Active queue is empty. Completed jobs clear automatically!
                      </div>
                    ) : (
                      activeOrders.map((o) => (
                        <div
                          key={o.id}
                          className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <p className="text-xs font-extrabold text-slate-950">
                                {o.order_code}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                {o.customer_label} •{' '}
                                {o.selected_printer_name || 'Auto / Waiting printer'}
                              </p>
                            </div>
                            <StatusBadge value={o.status} />
                          </div>
                          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={async () => {
                                await apiFetch(`/orders/${o.id}/mark-printed`, {
                                  method: 'POST',
                                  token: auth.accessToken,
                                });
                                loadAll(auth.accessToken, auth.user.role);
                              }}
                              className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                            >
                              Mark Printed
                            </button>
                            <button
                              type="button"
                              onClick={() => setSelectedOrderId(o.id)}
                              className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
                            >
                              Details
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteOrderItem(o.id, o.order_code)}
                              className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </section>
              </div>
            </div>
          )}

          {view === 'new_orders' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h1 className="text-xl font-bold text-slate-900">
                  New Orders ({newOrders.length})
                </h1>
                {newOrders.length > 1 && (
                  <button
                    type="button"
                    disabled={popupBusy}
                    onClick={acceptAllPending}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    Accept All ({newOrders.length})
                  </button>
                )}
              </div>
              {renderOrderTable(
                newOrders,
                'No new orders awaiting action.',
                false,
                true,
                false,
              )}
            </div>
          )}

          {view === 'active_orders' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h1 className="text-xl font-bold text-slate-900">Active Orders</h1>
                  <p className="text-xs text-slate-500">
                    Completed jobs and their uploaded files are removed automatically once printing finishes.
                  </p>
                </div>
                {activeOrders.length > 0 && (
                  <button
                    type="button"
                    onClick={() => clearOrderBucket('active', 'all active orders')}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Clear All
                  </button>
                )}
              </div>
              {renderOrderTable(
                activeOrders,
                'No orders currently queued or printing.',
                true,
                false,
                true,
              )}
            </div>
          )}

          {view === 'failed_orders' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h1 className="text-xl font-bold text-slate-900">
                  Failed, Rejected &amp; Refund-Pending Orders
                </h1>
                {failedOrders.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      clearOrderBucket(
                        'failed',
                        'all failed, rejected & refund-pending orders',
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Clear All Old Orders
                  </button>
                )}
              </div>
              {renderOrderTable(
                failedOrders,
                'No failed or rejected orders.',
                true,
              )}
            </div>
          )}

          {view === 'printers' && (
            <PrinterManagementPanel
              token={auth.accessToken}
              printers={printers}
              devices={devices}
              onReload={() => loadAll(auth.accessToken, auth.user.role)}
            />
          )}

          {view === 'print_queue' && (
            <PrintQueuePanel
              token={auth.accessToken}
              queue={queue}
              printers={printers}
              onReload={() => loadAll(auth.accessToken, auth.user.role)}
            />
          )}

          {view === 'pricing' && (
            <PricingSettingsPanel
              token={auth.accessToken}
              pricing={pricing}
              onSaved={() => loadAll(auth.accessToken, auth.user.role)}
            />
          )}

          {view === 'upi_qr' && (
            <UpiAndProfilePanel
              token={auth.accessToken}
              shop={shop}
              mode="upi"
              onSaved={() => loadAll(auth.accessToken, auth.user.role)}
            />
          )}

          {view === 'settlements' && (
            <MerchantSettlementsPanel
              token={auth.accessToken}
              onOpenPayoutSettings={() => setView('upi_qr')}
            />
          )}

          {view === 'qr_poster' && (
            <ShopQrThemeStudio shop={shop} pricing={pricing} />
          )}

          {view === 'profile' && (
            <UpiAndProfilePanel
              token={auth.accessToken}
              shop={shop}
              pricing={pricing}
              mode="profile"
              onSaved={() => loadAll(auth.accessToken, auth.user.role)}
            />
          )}

          {view === 'subscription' && (
            <SubscriptionPanel
              token={auth.accessToken}
              subscription={subscription}
              onReload={() => loadAll(auth.accessToken, auth.user.role)}
            />
          )}

          {view === 'reports' && reports && (
            <div className="space-y-6">
              <h1 className="text-xl font-bold text-slate-900">
                Sales &amp; Order Reports
              </h1>
              <div className="grid gap-6 md:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <h3 className="text-sm font-bold text-slate-900">
                    Last 14 Days Daily Summary
                  </h3>
                  <table className="mt-3 w-full text-left text-xs">
                    <thead className="border-b border-slate-200 text-slate-500">
                      <tr>
                        <th className="py-2">Date</th>
                        <th className="py-2">Orders</th>
                        <th className="py-2">Revenue</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {reports.daily.length === 0 ? (
                        <tr>
                          <td colSpan={3} className="py-4 text-center text-slate-500">
                            No orders recorded in last 14 days.
                          </td>
                        </tr>
                      ) : (
                        reports.daily.map((d: { day: string; orders: number; revenue: string }) => (
                          <tr key={d.day}>
                            <td className="py-2">{d.day}</td>
                            <td className="py-2">{d.orders}</td>
                            <td className="py-2 font-semibold">₹{d.revenue}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <h3 className="text-sm font-bold text-slate-900">
                    Orders by Template &amp; Payment
                  </h3>
                  <div className="mt-3 space-y-2 text-xs">
                    {reports.byTemplate.map((t: { template_type: string; count: number; total: string }) => (
                      <div
                        key={t.template_type}
                        className="flex justify-between rounded bg-slate-50 px-3 py-2"
                      >
                        <span className="font-semibold uppercase">
                          {t.template_type}
                        </span>
                        <span>
                          {t.count} order(s) • ₹{t.total}
                        </span>
                      </div>
                    ))}
                    {reports.byPayment.map((p: { payment_method: string; verification_status: string; count: number; total: string }, i: number) => (
                      <div
                        key={i}
                        className="flex justify-between rounded border border-slate-100 px-3 py-2"
                      >
                        <span>
                          {p.payment_method.toUpperCase()} ({p.verification_status})
                        </span>
                        <span>
                          {p.count} • ₹{p.total}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {view === 'notifications' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h1 className="text-xl font-bold text-slate-900">
                  Desktop Notifications
                </h1>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={async () => {
                      await apiFetch('/notifications/read-all', {
                        method: 'PATCH',
                        token: auth.accessToken,
                      });
                      loadAll(auth.accessToken, auth.user.role);
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    Mark All Read
                  </button>
                  <button
                    onClick={async () => {
                      await apiFetch('/notifications?scope=old', {
                        method: 'DELETE',
                        token: auth.accessToken,
                      });
                      loadAll(auth.accessToken, auth.user.role);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete Old
                  </button>
                  {notifications.length > 0 && (
                    <button
                      onClick={async () => {
                        if (!confirm('Delete all notifications?')) return;
                        await apiFetch('/notifications?scope=all', {
                          method: 'DELETE',
                          token: auth.accessToken,
                        });
                        loadAll(auth.accessToken, auth.user.role);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Clear All
                    </button>
                  )}
                </div>
              </div>
              <div className="space-y-2">
                {notifications.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                    No notifications yet.
                  </div>
                ) : (
                  notifications.map((n) => (
                    <div
                      key={n.id}
                      className={`rounded-xl border p-4 text-xs ${
                        n.read_at
                          ? 'border-slate-200 bg-white'
                          : 'border-blue-200 bg-blue-50/60'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <strong className="text-sm text-slate-900">
                            {n.title}
                          </strong>
                          <p className="mt-1 text-slate-700">{n.body}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="text-slate-500">
                            {new Date(n.created_at).toLocaleString()}
                          </span>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/notifications/${n.id}`, {
                                method: 'DELETE',
                                token: auth.accessToken,
                              });
                              loadAll(auth.accessToken, auth.user.role);
                            }}
                            title="Delete notification"
                            className="rounded-md p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {view === 'account' && (
            <div className="space-y-6">
              <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
                <h2 className="text-base font-bold text-slate-900">
                  Account &amp; Staff Access
                </h2>
                <p className="mt-1 text-xs text-slate-600">
                  Signed in as <strong>{auth.user.email}</strong> ({auth.user.role}).
                </p>

                {auth.user.role === 'shopkeeper' && (
                  <div className="mt-5 space-y-4">
                    <form
                      onSubmit={createStaff}
                      className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-4"
                    >
                      <input
                        type="text"
                        required
                        placeholder="Staff Full Name"
                        value={staffForm.fullName}
                        onChange={(e) =>
                          setStaffForm((s) => ({ ...s, fullName: e.target.value }))
                        }
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                      />
                      <input
                        type="email"
                        required
                        placeholder="Staff Email"
                        value={staffForm.email}
                        onChange={(e) =>
                          setStaffForm((s) => ({ ...s, email: e.target.value }))
                        }
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                      />
                      <input
                        type="password"
                        required
                        minLength={8}
                        placeholder="Password (min 8)"
                        value={staffForm.password}
                        onChange={(e) =>
                          setStaffForm((s) => ({ ...s, password: e.target.value }))
                        }
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                      />
                      <button
                        type="submit"
                        className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                      >
                        Add Staff Member
                      </button>
                    </form>

                    <div className="space-y-2">
                      {staffList.map((u) => (
                        <div
                          key={u.id}
                          className="flex items-center justify-between rounded-lg border border-slate-200 px-4 py-2.5 text-xs"
                        >
                          <div>
                            <p className="font-semibold text-slate-900">
                              {u.full_name} ({u.role})
                            </p>
                            <p className="text-slate-500">{u.email}</p>
                          </div>
                          <StatusBadge value={u.is_active ? 'active' : 'suspended'} />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      {(() => {
        const activePopupOrder =
          newOrders.find(
            (o) => !actedOrderIds.includes(`${o.id}:${o.payment_status || 'unpaid'}`),
          ) || null;
        if (!activePopupOrder) return null;
        return (
          <div
            role="alertdialog"
            aria-label="Incoming print order"
            className="fixed right-5 top-16 z-50 w-72 rounded-xl border-2 border-slate-900 bg-white p-4 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                ORDER ID
              </p>
              {activePopupOrder.payment_method === 'upi' && (
                <StatusBadge value={activePopupOrder.payment_status} />
              )}
            </div>
            <p className="mt-0.5 text-lg font-extrabold tracking-tight text-slate-950">
              {activePopupOrder.order_code}
            </p>
            <p className="mt-1 truncate text-xs text-slate-600">
              {activePopupOrder.items?.[0]?.displayName || 'Print Order'} • ₹
              {Number(activePopupOrder.total_amount).toFixed(2)}
            </p>
            {activePopupOrder.customer_reference && (
              <p className="mt-1 truncate rounded bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-800">
                UPI UTR/Ref: {activePopupOrder.customer_reference}
              </p>
            )}
            {popupError && (
              <p className="mt-1.5 text-[11px] font-semibold text-rose-600">
                {popupError}
              </p>
            )}
            <div className="mt-3 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={popupBusy}
                onClick={() =>
                  handlePopupDecision(activePopupOrder.id, 'accept')
                }
                className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {activePopupOrder.payment_method === 'upi' &&
                activePopupOrder.payment_status !== 'verified'
                  ? 'Verify Paid'
                  : 'Accept'}
              </button>
              <button
                type="button"
                disabled={popupBusy}
                onClick={() =>
                  handlePopupDecision(activePopupOrder.id, 'reject')
                }
                className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
              >
                Reject
              </button>
            </div>
          </div>
        );
      })()}

      {selectedOrderId && (
        <OrderDetailModal
          orderId={selectedOrderId}
          token={auth.accessToken}
          onClose={() => setSelectedOrderId(null)}
          onUpdated={() => loadAll(auth.accessToken, auth.user.role)}
        />
      )}
    </div>
  );
}
