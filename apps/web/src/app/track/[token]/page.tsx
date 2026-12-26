'use client';

import React, { use, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { io } from 'socket.io-client';
import {
  CheckCircle2,
  Clock,
  ShieldCheck,
  Trash2,
  AlertTriangle,
  RefreshCw,
  QrCode,
  CreditCard,
} from 'lucide-react';
import { apiFetch, API_URL } from '@/lib/api';
import {
  GatewayEnvironment,
  GatewayProvider,
  openCashfreeCheckoutModal,
  openRazorpayCheckoutModal,
} from '@/lib/razorpay';
import { BrandLogo } from '@/components/BrandLogo';
import { StatusBadge } from '@/components/StatusBadge';

interface TrackedOrderResponse {
  order: {
    id: string;
    orderCode: string;
    customerLabel: string;
    status: string;
    rejectionReason: string | null;
    totalAmount: number;
    platformFee: number;
    paymentMethod: 'upi' | 'cash' | 'razorpay' | 'cashfree';
    paymentStatus: string;
    createdAt: string;
  };
  shop: {
    slug: string;
    name: string;
    address: string;
    contactPhone: string;
    upiId: string | null;
    upiQrUrl: string | null;
    cashPolicy: string;
  };
  payment: {
    verificationStatus: string;
    customerReference: string | null;
    verificationNote: string | null;
    refundInstructions: string | null;
    providerName?: string | null;
    gatewayOrderId?: string | null;
    gatewayPaymentId?: string | null;
    gatewayRefundId?: string | null;
  };
  items: Array<{
    id: string;
    template_type: string;
    display_name: string;
    effective_pages: number;
    copies: number;
    paper_size: string;
    color_mode: string;
    duplex: string;
    aadhaar_masked: boolean;
    item_price: string;
  }>;
  privacy: {
    totalFiles: number;
    activeFilesRemaining: number;
    isSensitiveAadhaar: boolean;
    allFilesDeleted: boolean;
    scheduledDeleteAfter: string;
    policySummary: string;
  };
}

export default function TrackOrderPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = use(params);
  const [data, setData] = useState<TrackedOrderResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [complaintCat, setComplaintCat] = useState('payment_dispute');
  const [complaintDesc, setComplaintDesc] = useState('');
  const [complaintContact, setComplaintContact] = useState('');
  const [complaintSent, setComplaintSent] = useState(false);

  const [payBusy, setPayBusy] = useState(false);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [simGatewayOrderId, setSimGatewayOrderId] = useState<string | null>(null);
  const [simProvider, setSimProvider] = useState<GatewayProvider>('razorpay');
  const autoLaunchDoneRef = useRef(false);
  const returnVerifyDoneRef = useRef(false);

  async function handleStartGatewayPayment() {
    setPayBusy(true);
    setPayError(null);
    try {
      const gwOrder = await apiFetch<{
        provider: GatewayProvider;
        environment?: GatewayEnvironment;
        gatewayOrderId: string;
        paymentSessionId?: string;
        amountPaise: number;
        keyId: string | null;
        isSimulated: boolean;
        alreadyVerified?: boolean;
        orderCode: string;
        shopName: string;
      }>(`/payments/track/${token}/gateway/order`, {
        method: 'POST',
      });

      if (gwOrder.alreadyVerified) {
        await fetchOrder();
        return;
      }

      if (gwOrder.isSimulated) {
        setSimProvider(gwOrder.provider || 'razorpay');
        setSimGatewayOrderId(gwOrder.gatewayOrderId);
        setPayBusy(false);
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
            await apiFetch(`/payments/track/${token}/gateway/verify`, {
              method: 'POST',
              body: JSON.stringify({
                gatewayOrderId: gwOrder.gatewayOrderId,
              }),
            });
            await fetchOrder();
          },
        });
        return;
      }

      if (!gwOrder.keyId) {
        throw new Error('Gateway key missing on server.');
      }

      await openRazorpayCheckoutModal({
        keyId: gwOrder.keyId,
        amountPaise: gwOrder.amountPaise,
        gatewayOrderId: gwOrder.gatewayOrderId,
        name: gwOrder.shopName || 'Print Hub',
        description: `Print Order ${gwOrder.orderCode}`,
        onSuccess: async (resp) => {
          await apiFetch(`/payments/track/${token}/gateway/verify`, {
            method: 'POST',
            body: JSON.stringify({
              gatewayOrderId: resp.razorpay_order_id,
              gatewayPaymentId: resp.razorpay_payment_id,
              signature: resp.razorpay_signature,
            }),
          });
          await fetchOrder();
        },
        onDismiss: () => setPayBusy(false),
      });
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Unable to start online checkout.');
    } finally {
      setPayBusy(false);
    }
  }

  async function handleVerifyExistingPayment(explicitOrderId?: string) {
    setVerifyBusy(true);
    setPayError(null);
    try {
      await apiFetch(`/payments/track/${token}/gateway/verify`, {
        method: 'POST',
        body: JSON.stringify(
          explicitOrderId ? { gatewayOrderId: explicitOrderId } : {},
        ),
      });
      await fetchOrder();
    } catch (err) {
      setPayError(
        err instanceof Error
          ? err.message
          : 'Unable to verify payment status yet.',
      );
    } finally {
      setVerifyBusy(false);
    }
  }

  async function handleConfirmSimulatedPayment() {
    if (!simGatewayOrderId) return;
    setPayBusy(true);
    setPayError(null);
    try {
      await apiFetch(`/payments/track/${token}/gateway/simulate`, {
        method: 'POST',
        body: JSON.stringify({ gatewayOrderId: simGatewayOrderId }),
      });
      setSimGatewayOrderId(null);
      await fetchOrder();
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Simulation failed.');
    } finally {
      setPayBusy(false);
    }
  }

  async function fetchOrder() {
    try {
      const res = await apiFetch<TrackedOrderResponse>(`/orders/track/${token}`);
      setData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load order.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchOrder();
    const poll = setInterval(fetchOrder, 5000);
    const socket = io(`${API_URL}/realtime`, { transports: ['websocket'] });
    socket.on('connect', () => {
      socket.emit('join_order', { trackingToken: token });
    });
    socket.on('order.updated', () => {
      fetchOrder();
    });
    return () => {
      clearInterval(poll);
      socket.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  useEffect(() => {
    if (!data || typeof window === 'undefined') return;
    const { order, payment } = data;
    const isOnlineOrder = ['razorpay', 'cashfree'].includes(order.paymentMethod);
    const isOpenOrder = !['rejected', 'cancelled', 'expired'].includes(
      order.status,
    );
    if (!isOnlineOrder || !isOpenOrder || order.paymentStatus === 'verified') {
      return;
    }

    const url = new URL(window.location.href);
    const cfOrderIdParam =
      url.searchParams.get('cf_order_id') || url.searchParams.get('order_id');
    const shouldAutoPay = url.searchParams.get('pay') === '1';

    if (cfOrderIdParam && !returnVerifyDoneRef.current) {
      returnVerifyDoneRef.current = true;
      url.searchParams.delete('cf_order_id');
      url.searchParams.delete('order_id');
      window.history.replaceState({}, '', url.pathname + url.search);
      void handleVerifyExistingPayment(
        cfOrderIdParam || payment.gatewayOrderId || undefined,
      );
      return;
    }

    if (shouldAutoPay && !autoLaunchDoneRef.current) {
      autoLaunchDoneRef.current = true;
      url.searchParams.delete('pay');
      window.history.replaceState({}, '', url.pathname + url.search);
      void handleStartGatewayPayment();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  async function handleCancelOrder() {
    if (!confirm('Cancel this print order? Your uploaded files will be deleted immediately.')) {
      return;
    }
    try {
      await apiFetch(`/orders/track/${token}/cancel`, { method: 'POST' });
      await fetchOrder();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Could not cancel order.');
    }
  }

  async function handleComplaint(e: React.FormEvent) {
    e.preventDefault();
    if (!complaintDesc.trim()) return;
    try {
      await apiFetch(`/orders/track/${token}/complaint`, {
        method: 'POST',
        body: JSON.stringify({
          category: complaintCat,
          description: complaintDesc,
          contactInfo: complaintContact,
        }),
      });
      setComplaintSent(true);
      setComplaintDesc('');
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to submit complaint.');
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-600">
        Loading your order status...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <BrandLogo />
        <div className="mt-6 rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
          {error || 'Order not found.'}
        </div>
        <Link href="/" className="mt-4 inline-block text-sm font-semibold text-blue-600">
          Return Home
        </Link>
      </div>
    );
  }

  const { order, shop, payment, items, privacy } = data;
  const canCancel = [
    'pending',
    'payment_pending',
    'awaiting_payment_verification',
  ].includes(order.status);

  return (
    <div className="min-h-screen bg-slate-50 pb-14">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
          <Link href={`/shop/${shop.slug}`}>
            <BrandLogo size="sm" subtitle={shop.name} />
          </Link>
          <button
            type="button"
            onClick={fetchOrder}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
        </div>
      </header>

      <main className="mx-auto mt-6 max-w-3xl space-y-5 px-4">
        {/* Status Banner */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Order Tracking ID
              </p>
              <h1 className="mt-0.5 text-2xl font-bold text-slate-900">
                {order.orderCode}
              </h1>
              <p className="mt-1 text-xs text-slate-600">
                Pickup at <strong>{shop.name}</strong> • {shop.address}
              </p>
            </div>
            <div className="flex flex-col items-end gap-1.5">
              <StatusBadge value={order.status} />
              <span className="text-xs font-semibold uppercase text-slate-600">
                {order.paymentMethod}
              </span>
            </div>
          </div>

          {order.rejectionReason && (
            <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
              <strong>Shopkeeper Note:</strong> {order.rejectionReason}
            </div>
          )}

          {payment.refundInstructions && (
            <div className="mt-4 rounded-lg border border-purple-200 bg-purple-50 p-3.5 text-xs text-purple-900">
              <strong>Manual Refund Required:</strong> {payment.refundInstructions}
            </div>
          )}

          {canCancel && (
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={handleCancelOrder}
                className="rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
              >
                Cancel Order &amp; Delete Files
              </button>
            </div>
          )}
        </div>

        {/* Automatic Online Payment Gateway Card */}
        {['razorpay', 'cashfree'].includes(order.paymentMethod) &&
          !['rejected', 'cancelled', 'expired'].includes(order.status) && (
            <div className="rounded-xl border border-blue-200 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                  <CreditCard className="h-5 w-5 text-blue-600" />
                  Online Payment — ₹{order.totalAmount.toFixed(2)}
                </h2>
                <StatusBadge value={order.paymentStatus} />
              </div>

              {order.paymentStatus === 'verified' ? (
                <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                  <strong>Payment Verified Automatically</strong>
                  {payment.gatewayPaymentId ? ` (Payment ID: ${payment.gatewayPaymentId})` : ''}. Your order is processed without manual verification delay.
                </div>
              ) : (
                <div className="mt-3 space-y-3">
                  <p className="text-xs text-slate-600">
                    Complete payment via{' '}
                    {order.paymentMethod === 'cashfree' ? 'Cashfree' : 'Razorpay'}{' '}
                    (UPI, GPay, PhonePe, Cards, Netbanking) to start printing automatically.
                  </p>
                  {payError && (
                    <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
                      {payError}
                    </div>
                  )}
                  {simGatewayOrderId ? (
                    <div className="space-y-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
                      <p className="font-bold">
                        {simProvider === 'cashfree' ? 'Cashfree' : 'Razorpay'} Test Simulator (Order: {simGatewayOrderId})
                      </p>
                      <p>
                        Gateway keys are not set; click below to complete HMAC-signed test verification.
                      </p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={payBusy}
                          onClick={handleConfirmSimulatedPayment}
                          className="rounded-lg bg-emerald-600 px-3.5 py-2 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          {payBusy ? 'Verifying...' : `Confirm Test Pay ₹${order.totalAmount.toFixed(2)}`}
                        </button>
                        <button
                          type="button"
                          onClick={() => setSimGatewayOrderId(null)}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-semibold text-slate-700"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        disabled={payBusy || verifyBusy}
                        onClick={handleStartGatewayPayment}
                        className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                      >
                        <CreditCard className="h-4 w-4" />
                        {payBusy
                          ? 'Opening Checkout...'
                          : `Pay ₹${order.totalAmount.toFixed(2)} Now`}
                      </button>
                      {payment.gatewayOrderId && (
                        <button
                          type="button"
                          disabled={payBusy || verifyBusy}
                          onClick={() => handleVerifyExistingPayment()}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${verifyBusy ? 'animate-spin' : ''}`}
                          />
                          {verifyBusy ? 'Checking...' : 'Verify Payment Status'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

        {/* UPI QR Display (when paying via UPI) */}
        {order.paymentMethod === 'upi' &&
          !['rejected', 'cancelled', 'expired'].includes(order.status) && (
            <div className="rounded-xl border border-blue-200 bg-white p-5 shadow-sm">
              <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                <QrCode className="h-5 w-5 text-blue-600" />
                Pay ₹{order.totalAmount.toFixed(2)} via Shop UPI QR
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                Scan the shop&apos;s UPI QR below using any UPI app to pay{' '}
                <strong>₹{order.totalAmount.toFixed(2)}</strong> at the counter.
              </p>

              <div className="mt-4 flex flex-col items-center gap-5 sm:flex-row">
                {shop.upiQrUrl && (
                  <img
                    src={shop.upiQrUrl}
                    alt={`${shop.name} UPI QR`}
                    className="h-44 w-44 rounded-xl border border-slate-200 bg-white p-2"
                  />
                )}
                {shop.upiId && (
                  <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs">
                    UPI ID: <strong className="text-slate-900">{shop.upiId}</strong>
                  </div>
                )}
              </div>
            </div>
          )}

        {/* Items Summary */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-bold text-slate-900">Print Items</h2>
          <div className="mt-3 divide-y divide-slate-100">
            {items.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between py-2.5 text-sm"
              >
                <div>
                  <p className="font-semibold text-slate-900">{item.display_name}</p>
                  <p className="text-xs text-slate-500">
                    {item.effective_pages} pg • {item.copies} copy •{' '}
                    {item.paper_size} • {item.color_mode.toUpperCase()} •{' '}
                    {item.duplex}
                    {item.aadhaar_masked ? ' • Masked Aadhaar' : ''}
                  </p>
                </div>
                <span className="font-bold text-slate-900">
                  ₹{Number(item.item_price).toFixed(2)}
                </span>
              </div>
            ))}
          </div>
          <div className="mt-3 flex justify-between border-t border-slate-200 pt-3 text-sm font-bold text-slate-900">
            <span>Total (Platform Fee ₹0.00)</span>
            <span>₹{order.totalAmount.toFixed(2)}</span>
          </div>
        </div>

        {/* Document Privacy & Deletion Policy Card */}
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-950">
          <div className="flex items-center gap-2 font-bold">
            {privacy.allFilesDeleted ? (
              <>
                <Trash2 className="h-4 w-4 text-emerald-700" />
                Uploaded Files Deleted ({privacy.totalFiles} file(s) shredded)
              </>
            ) : (
              <>
                <ShieldCheck className="h-4 w-4 text-emerald-700" />
                Encrypted Private Storage ({privacy.activeFilesRemaining} file(s)
                pending print)
              </>
            )}
          </div>
          <p className="mt-1 text-emerald-900">{privacy.policySummary}</p>
        </div>

        {/* Complaint / Payment Dispute Form */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            Report Issue or Payment Dispute
          </h2>
          {complaintSent ? (
            <div className="mt-3 flex items-center gap-2 rounded-lg bg-emerald-50 p-3 text-xs text-emerald-800">
              <CheckCircle2 className="h-4 w-4" />
              Your report has been logged for Print Hub Platform Administrators.
            </div>
          ) : (
            <form onSubmit={handleComplaint} className="mt-3 space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <select
                  value={complaintCat}
                  onChange={(e) => setComplaintCat(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="payment_dispute">UPI / Payment Dispute</option>
                  <option value="refund">Manual Refund Issue</option>
                  <option value="print_quality">Print Quality Issue</option>
                  <option value="delay">Order Delay</option>
                  <option value="privacy">Document Privacy Concern</option>
                  <option value="other">Other</option>
                </select>
                <input
                  type="text"
                  value={complaintContact}
                  onChange={(e) => setComplaintContact(e.target.value)}
                  placeholder="Optional phone/email for follow-up"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <textarea
                rows={2}
                value={complaintDesc}
                onChange={(e) => setComplaintDesc(e.target.value)}
                placeholder="Describe the issue clearly..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
              <button
                type="submit"
                className="rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
              >
                Submit Report to Admin
              </button>
            </form>
          )}
        </div>

        <div className="flex items-center justify-center gap-2 text-xs text-slate-500">
          <Clock className="h-3.5 w-3.5" />
          Save this page link to track your order anytime without logging in.
        </div>
      </main>
    </div>
  );
}
