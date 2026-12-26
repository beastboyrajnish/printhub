'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Monitor, Plus, RefreshCw, KeyRound, Download, Trash2 } from 'lucide-react';
import { API_URL, apiFetch } from '@/lib/api';
import { StatusBadge } from '@/components/StatusBadge';

const WINDOWS_AGENT_DOWNLOAD_URL =
  process.env.NEXT_PUBLIC_WINDOWS_AGENT_URL || '/api/download/windows-agent';

export function PrinterManagementPanel({
  token,
  printers,
  devices,
  onReload,
}: {
  token: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  printers: any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  devices: any[];
  onReload: () => void;
}) {
  const [pairingInfo, setPairingInfo] = useState<{
    pairingCode: string;
    expiresAt: string;
  } | null>(null);
  const [newPrinter, setNewPrinter] = useState({
    name: '',
    connectionType: 'usb' as 'usb' | 'lan' | 'wifi' | 'manual',
    supportsColor: false,
    supportsBw: true,
    supportsDuplex: false,
  });

  async function generatePairingCode() {
    const res = await apiFetch<{ pairingCode: string; expiresAt: string }>(
      '/agent/pairing-code',
      {
        method: 'POST',
        token,
        body: JSON.stringify({ deviceName: 'Shop Windows PC' }),
      },
    );
    setPairingInfo(res);
    onReload();
  }

  async function addPrinter(e: React.FormEvent) {
    e.preventDefault();
    if (!newPrinter.name.trim()) return;
    await apiFetch('/printers', {
      method: 'POST',
      token,
      body: JSON.stringify({
        ...newPrinter,
        paperSizes: ['A4', 'Legal', 'Letter'],
      }),
    });
    setNewPrinter({
      name: '',
      connectionType: 'usb',
      supportsColor: false,
      supportsBw: true,
      supportsDuplex: false,
    });
    onReload();
  }

  async function togglePrinterEnabled(printerId: string, isEnabled: boolean) {
    await apiFetch(`/printers/${printerId}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify({ isEnabled }),
    });
    onReload();
  }

  return (
    <div className="space-y-6">
      {/* Windows Local Agent Pairing */}
      <div className="rounded-xl border border-blue-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Monitor className="h-5 w-5 text-blue-600" />
              Print Hub Windows Local Agent
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Connect your Windows PC to auto-detect USB, LAN, and Wi-Fi printers
              and dispatch authorized jobs directly to Windows Print Spooler.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={WINDOWS_AGENT_DOWNLOAD_URL}
              download="PrintHubLocalAgent-win-x64.zip"
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100"
            >
              <Download className="h-3.5 w-3.5" /> Download Windows Agent (.zip)
            </a>
            <Link
              href="/download"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Setup Guide
            </Link>
            <button
              onClick={generatePairingCode}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              <KeyRound className="h-3.5 w-3.5" /> Generate Pairing Code
            </button>
          </div>
        </div>

        {pairingInfo && (
          <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm">
            <p className="text-xs font-semibold text-blue-900">
              Enter this Pairing Code in the Print Hub Windows Local Agent Setup Wizard:
            </p>
            <p className="mt-1 font-mono text-2xl font-bold tracking-widest text-blue-700">
              {pairingInfo.pairingCode}
            </p>
            <p className="mt-1 text-xs text-blue-800">
              Backend API URL:{' '}
              <span className="font-mono font-semibold">
                {API_URL.startsWith('http')
                  ? API_URL
                  : 'https://printhub-api-u122.onrender.com'}
              </span>{' '}
              • Expires at {new Date(pairingInfo.expiresAt).toLocaleTimeString()}.
            </p>
          </div>
        )}

        <div className="mt-4 space-y-2">
          <p className="text-xs font-semibold uppercase text-slate-500">
            Paired Windows PCs ({devices.length})
          </p>
          {devices.length === 0 ? (
            <p className="text-xs text-slate-500">
              No Windows Local Agent paired yet. You can still process orders manually by downloading print-ready PDFs.
            </p>
          ) : (
            devices.map((d) => (
              <div
                key={d.id}
                className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-semibold text-slate-900">
                    {d.device_name}
                  </span>{' '}
                  <span className="text-slate-500">
                    ({d.os_info || 'Windows'} • v{d.agent_version || '1.0'})
                  </span>
                </div>
                <StatusBadge value={d.status} />
              </div>
            ))
          )}
        </div>
      </div>

      {/* Configured Printers */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-bold text-slate-900">
          Configured Printers
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Availability is only marked Online when verified by the Windows Local Agent (or marked Simulated Dev Printer in development seed).
        </p>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2.5">Printer</th>
                <th className="px-3 py-2.5">Connection</th>
                <th className="px-3 py-2.5">Capabilities</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5">Enabled</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {printers.map((p) => (
                <tr key={p.id}>
                  <td className="px-3 py-2.5">
                    <p className="font-semibold text-slate-900">{p.name}</p>
                    <p className="text-[11px] text-slate-500">
                      {p.driver_name}
                      {p.is_simulated ? ' • Simulated Dev Printer' : ''}
                    </p>
                  </td>
                  <td className="px-3 py-2.5 uppercase">{p.connection_type}</td>
                  <td className="px-3 py-2.5">
                    {p.supports_bw ? 'B&W ' : ''}
                    {p.supports_color ? '• Colour ' : ''}
                    {p.supports_duplex ? '• Duplex ' : ''}
                    • {(p.paper_sizes || []).join(', ')}
                  </td>
                  <td className="px-3 py-2.5">
                    <StatusBadge value={p.status} />
                  </td>
                  <td className="px-3 py-2.5">
                    <button
                      onClick={() => togglePrinterEnabled(p.id, !p.is_enabled)}
                      className={`rounded px-2.5 py-1 text-xs font-semibold ${
                        p.is_enabled
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {p.is_enabled ? 'Enabled' : 'Disabled'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <form
          onSubmit={addPrinter}
          className="mt-5 grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-5"
        >
          <input
            type="text"
            value={newPrinter.name}
            onChange={(e) =>
              setNewPrinter((p) => ({ ...p, name: e.target.value }))
            }
            placeholder="Manual Printer Name"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:col-span-2"
          />
          <select
            value={newPrinter.connectionType}
            onChange={(e) =>
              setNewPrinter((p) => ({
                ...p,
                connectionType: e.target.value as 'usb' | 'lan' | 'wifi' | 'manual',
              }))
            }
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
          >
            <option value="usb">USB</option>
            <option value="lan">LAN</option>
            <option value="wifi">Wi-Fi</option>
            <option value="manual">Manual</option>
          </select>
          <div className="flex items-center gap-3 text-xs">
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={newPrinter.supportsColor}
                onChange={(e) =>
                  setNewPrinter((p) => ({
                    ...p,
                    supportsColor: e.target.checked,
                  }))
                }
              />
              Colour
            </label>
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={newPrinter.supportsDuplex}
                onChange={(e) =>
                  setNewPrinter((p) => ({
                    ...p,
                    supportsDuplex: e.target.checked,
                  }))
                }
              />
              Duplex
            </label>
          </div>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <Plus className="h-3.5 w-3.5" /> Add Printer
          </button>
        </form>
      </div>
    </div>
  );
}

export function PrintQueuePanel({
  token,
  queue,
  printers,
  onReload,
}: {
  token: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  queue: any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  printers: any[];
  onReload: () => void;
}) {
  async function assignPrinter(jobId: string, printerId: string) {
    if (!printerId) return;
    await apiFetch(`/printers/queue/${jobId}/assign-printer`, {
      method: 'POST',
      token,
      body: JSON.stringify({ printerId }),
    });
    onReload();
  }

  async function retryJob(jobId: string) {
    await apiFetch(`/printers/queue/${jobId}/retry`, {
      method: 'POST',
      token,
    });
    onReload();
  }

  async function deleteJob(jobId: string) {
    await apiFetch(`/printers/queue/${jobId}`, {
      method: 'DELETE',
      token,
    });
    onReload();
  }

  async function clearQueue(scope: 'completed' | 'all') {
    if (
      scope === 'all' &&
      !confirm('Clear ALL print jobs from the queue?')
    ) {
      return;
    }
    await apiFetch('/printers/queue/clear', {
      method: 'POST',
      token,
      body: JSON.stringify({ scope }),
    });
    onReload();
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-slate-900">Print Queue</h2>
          <p className="text-xs text-slate-500">
            Completed jobs leave the queue automatically with files deleted; idempotency UIDs prevent duplicate printing.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {queue.length > 0 && (
            <>
              <button
                onClick={() => clearQueue('completed')}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Clear Failed / Cancelled
              </button>
              <button
                onClick={() => clearQueue('all')}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
              >
                <Trash2 className="h-3.5 w-3.5" /> Clear All
              </button>
            </>
          )}
          <button
            onClick={onReload}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
        </div>
      </div>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500">
            <tr>
              <th className="px-3 py-2.5">Order</th>
              <th className="px-3 py-2.5">Job Status</th>
              <th className="px-3 py-2.5">Assigned Printer</th>
              <th className="px-3 py-2.5">Dispatch</th>
              <th className="px-3 py-2.5">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {queue.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3 py-8 text-center text-slate-500">
                  Print queue is empty.
                </td>
              </tr>
            ) : (
              queue.map((job) => (
                <tr key={job.id}>
                  <td className="px-3 py-2.5">
                    <p className="font-semibold text-slate-900">{job.order_code}</p>
                    <p className="text-[11px] text-slate-500">
                      {job.customer_label} • Attempts: {job.attempts}
                    </p>
                  </td>
                  <td className="px-3 py-2.5">
                    <StatusBadge value={job.status} />
                    {typeof job.active_files_count === 'number' &&
                      job.active_files_count === 0 && (
                        <p className="mt-1 text-[10px] font-medium text-emerald-700">
                          Files Deleted
                        </p>
                      )}
                    {job.error_message && (
                      <p className="mt-1 text-[11px] text-rose-700">
                        {job.error_message}
                      </p>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <select
                      value={job.printer_id || ''}
                      onChange={(e) => assignPrinter(job.id, e.target.value)}
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                    >
                      <option value="">-- Unassigned (Select Printer) --</option>
                      {printers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.status})
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-2.5 uppercase">{job.dispatch_mode}</td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {['failed', 'paused'].includes(job.status) && (
                        <button
                          onClick={() => retryJob(job.id)}
                          className="rounded border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                        >
                          Re-queue Safely
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => deleteJob(job.id)}
                        title="Delete queue item"
                        className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                      >
                        <Trash2 className="h-3 w-3" /> Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
