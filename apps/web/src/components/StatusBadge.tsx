import React from 'react';

const STATUS_STYLES: Record<string, string> = {
  pending: 'bg-amber-50 text-amber-800 border-amber-200',
  payment_pending: 'bg-amber-50 text-amber-800 border-amber-200',
  awaiting_payment_verification: 'bg-orange-50 text-orange-800 border-orange-200',
  accepted: 'bg-blue-50 text-blue-800 border-blue-200',
  queued: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  printing: 'bg-sky-50 text-sky-800 border-sky-200',
  printed: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  ready_for_pickup: 'bg-emerald-100 text-emerald-900 border-emerald-300',
  collected: 'bg-slate-100 text-slate-700 border-slate-200',
  rejected: 'bg-rose-50 text-rose-800 border-rose-200',
  cancelled: 'bg-slate-100 text-slate-600 border-slate-200',
  refund_pending: 'bg-purple-50 text-purple-800 border-purple-200',
  refunded: 'bg-slate-100 text-slate-700 border-slate-200',
  print_failed: 'bg-rose-100 text-rose-900 border-rose-300',
  expired: 'bg-slate-100 text-slate-500 border-slate-200',
  unpaid: 'bg-amber-50 text-amber-800 border-amber-200',
  reported: 'bg-orange-50 text-orange-800 border-orange-200',
  verified: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  online: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  offline: 'bg-slate-100 text-slate-600 border-slate-200',
  unknown: 'bg-amber-50 text-amber-700 border-amber-200',
  error: 'bg-rose-50 text-rose-800 border-rose-200',
  trial: 'bg-blue-50 text-blue-800 border-blue-200',
  active: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  grace_period: 'bg-amber-50 text-amber-800 border-amber-200',
  suspended: 'bg-rose-50 text-rose-800 border-rose-200',
  running: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  paused: 'bg-amber-50 text-amber-800 border-amber-200',
  emergency_stopped: 'bg-rose-100 text-rose-900 border-rose-300',
};

export function StatusBadge({ value }: { value: string }) {
  const style =
    STATUS_STYLES[value] || 'bg-slate-100 text-slate-700 border-slate-200';
  const label = value.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${style}`}
    >
      {label}
    </span>
  );
}
