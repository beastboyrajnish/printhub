'use client';

import React, { useEffect, useState } from 'react';
import { X, Download, CheckCircle2, XCircle, Printer, Banknote } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { StatusBadge } from '@/components/StatusBadge';

export function OrderDetailModal({
  orderId,
  token,
  onClose,
  onUpdated,
}: {
  orderId: string;
  token: string;
  onClose: () => void;
  onUpdated: () => void;
}) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [detail, setDetail] = useState<{ order: any; items: any[]; printJobs: any[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionBusy, setActionBusy] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const res = await apiFetch<{ order: unknown; items: unknown[]; printJobs: unknown[] }>(
        `/orders/${orderId}`,
        { token },
      );
      setDetail(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load order.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);

  async function runAction(path: string, body?: unknown) {
    setActionBusy(true);
    setError(null);
    try {
      await apiFetch(path, {
        method: 'POST',
        token,
        body: body ? JSON.stringify(body) : undefined,
      });
      await load();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleDownloadPrintPdf(itemId: string) {
    setError(null);
    try {
      const res = await apiFetch<{ url: string }>(
        `/documents/order-item/${itemId}/signed-url`,
        { method: 'POST', token },
      );
      window.open(res.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'File unavailable or already deleted.',
      );
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <h2 className="text-lg font-bold text-slate-900">
            Order Details {detail ? `— ${detail.order.order_code}` : ''}
          </h2>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {loading && (
          <div className="py-10 text-center text-sm text-slate-500">
            Loading order details...
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
            {error}
          </div>
        )}

        {detail && (
          <div className="mt-4 space-y-5 text-sm">
            <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-3">
              <div>
                <p className="text-xs text-slate-500">Customer</p>
                <p className="font-semibold text-slate-900">
                  {detail.order.customer_label}
                </p>
                {detail.order.customer_note && (
                  <p className="mt-0.5 text-xs text-slate-600">
                    Note: {detail.order.customer_note}
                  </p>
                )}
              </div>
              <div>
                <p className="text-xs text-slate-500">Order Status</p>
                <div className="mt-1">
                  <StatusBadge value={detail.order.status} />
                </div>
              </div>
              <div>
                <p className="text-xs text-slate-500">Payment</p>
                <div className="mt-1 flex items-center gap-2">
                  <span className="font-bold uppercase text-slate-900">
                    {detail.order.payment_method}
                  </span>
                  <StatusBadge value={detail.order.payment_status} />
                </div>
                {detail.order.customer_reference && (
                  <p className="mt-0.5 text-xs text-slate-600">
                    Ref: {detail.order.customer_reference}
                  </p>
                )}
              </div>
            </div>

            {detail.order.refund_instructions && (
              <div className="rounded-lg border border-purple-200 bg-purple-50 p-3 text-xs text-purple-900">
                <strong>Refund Pending:</strong> {detail.order.refund_instructions}
              </div>
            )}

            {/* Items + Manual Print File Download */}
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                Documents &amp; Print Settings
              </h3>
              <div className="mt-2 space-y-2">
                {detail.items.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3.5"
                  >
                    <div>
                      <p className="font-semibold text-slate-900">
                        {item.display_name}{' '}
                        {item.template_type === 'aadhaar' && (
                          <span className="ml-1 rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-800">
                            Aadhaar A4
                          </span>
                        )}
                        {item.template_type === 'id_card' && (
                          <span className="ml-1 rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-indigo-800">
                            ID Card A4
                          </span>
                        )}
                        {item.template_type === 'pan' && (
                          <span className="ml-1 rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-800">
                            PAN Card A4
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-slate-600">
                        {item.effective_pages} pg • {item.copies} copy •{' '}
                        {item.paper_size} • {item.color_mode.toUpperCase()} •{' '}
                        {item.duplex}
                        {item.selected_pages && item.selected_pages !== 'all'
                          ? ` • Pages: ${item.selected_pages}`
                          : ''}
                        {item.aadhaar_masked ? ' • Masked Aadhaar' : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900">
                        ₹{Number(item.item_price).toFixed(2)}
                      </span>
                      {item.active_files_count > 0 ? (
                        <button
                          type="button"
                          onClick={() => handleDownloadPrintPdf(item.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Download Print PDF
                        </button>
                      ) : (
                        <span className="rounded bg-slate-100 px-2 py-1 text-[11px] text-slate-500">
                          File Deleted (Privacy)
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Payment Verification Controls */}
            {detail.order.payment_method === 'upi' &&
              ['unpaid', 'reported'].includes(detail.order.payment_status) &&
              !['rejected', 'cancelled', 'refund_pending'].includes(
                detail.order.status,
              ) && (
                <div className="rounded-xl border border-orange-200 bg-orange-50 p-4">
                  <p className="text-xs font-bold text-orange-950">
                    Manual UPI Verification Required (₹
                    {Number(detail.order.total_amount).toFixed(2)})
                  </p>
                  <p className="mt-0.5 text-xs text-orange-800">
                    Check your UPI app before verifying. Never accept unverified
                    prepaid orders for printing.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      disabled={actionBusy}
                      onClick={() =>
                        runAction(`/payments/${orderId}/verify`, {
                          decision: 'verified',
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Verify UPI Received
                    </button>
                    <button
                      disabled={actionBusy}
                      onClick={() =>
                        runAction(`/payments/${orderId}/verify`, {
                          decision: 'rejected',
                          note: 'Payment not received in shop UPI account',
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                    >
                      <XCircle className="h-3.5 w-3.5" /> Mark Unpaid
                    </button>
                  </div>
                </div>
              )}

            {detail.order.payment_method === 'cash' &&
              detail.order.payment_status !== 'verified' && (
                <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <span className="text-xs text-slate-700">
                    Cash Payment Status: <strong>{detail.order.payment_status}</strong>
                  </span>
                  <button
                    disabled={actionBusy}
                    onClick={() =>
                      runAction(`/payments/${orderId}/mark-cash-paid`, {})
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <Banknote className="h-3.5 w-3.5" /> Mark Cash Collected
                  </button>
                </div>
              )}

            {/* Order Lifecycle Action Buttons */}
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-4">
              {['pending', 'payment_pending', 'awaiting_payment_verification'].includes(
                detail.order.status,
              ) && (
                <>
                  <button
                    disabled={actionBusy}
                    onClick={() => runAction(`/orders/${orderId}/accept`)}
                    className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    Accept &amp; Queue Order
                  </button>
                  <button
                    disabled={actionBusy}
                    onClick={() => setShowRejectBox((v) => !v)}
                    className="rounded-lg border border-rose-300 px-4 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                  >
                    Reject Order
                  </button>
                </>
              )}

              {['accepted', 'queued', 'printing', 'print_failed'].includes(
                detail.order.status,
              ) && (
                <button
                  disabled={actionBusy}
                  onClick={() => runAction(`/orders/${orderId}/mark-printed`)}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Mark Printed (Manual Fallback &amp; Delete Files)
                </button>
              )}

              {detail.order.status === 'printed' && (
                <button
                  disabled={actionBusy}
                  onClick={() => runAction(`/orders/${orderId}/ready-for-pickup`)}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  Mark Ready for Pickup
                </button>
              )}

              {['printed', 'ready_for_pickup'].includes(detail.order.status) && (
                <button
                  disabled={actionBusy}
                  onClick={() => runAction(`/orders/${orderId}/collected`)}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  Mark Collected by Customer
                </button>
              )}

              {detail.order.payment_status === 'refund_pending' && (
                <button
                  disabled={actionBusy}
                  onClick={() =>
                    runAction(`/payments/${orderId}/mark-refunded`, {})
                  }
                  className="rounded-lg bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-700"
                >
                  Mark Manual Refund Settled
                </button>
              )}
            </div>

            {showRejectBox && (
              <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 p-3">
                <label className="block text-xs font-semibold text-rose-900">
                  Rejection Reason (shown to customer)
                </label>
                <input
                  type="text"
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="e.g. Blurry scan / Printer paper out / Payment not received"
                  className="w-full rounded-lg border border-rose-300 bg-white px-3 py-2 text-xs"
                />
                <button
                  disabled={actionBusy || !rejectReason.trim()}
                  onClick={() =>
                    runAction(`/orders/${orderId}/reject`, {
                      reason: rejectReason,
                    })
                  }
                  className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  Confirm Reject
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
