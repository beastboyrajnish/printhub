'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  Download,
  Monitor,
  CheckCircle2,
  ArrowLeft,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { BrandLogo } from '@/components/BrandLogo';

const CHUNK_API_PATH = '/api/download/windows-agent';
const GITHUB_DIRECT_ZIP =
  'https://github.com/beastboyrajnish/printhub/releases/download/windows-agent-latest/PrintHubLocalAgent-win-x64.zip';
const GITHUB_RELEASE_PAGE =
  'https://github.com/beastboyrajnish/printhub/releases/tag/windows-agent-latest';
const CHUNK_SIZE = 12 * 1024 * 1024; // 12 MiB verified slices

function hasValidZipBoundaries(parts: Uint8Array[]): boolean {
  if (parts.length === 0) return false;
  const first = parts[0];
  const last = parts[parts.length - 1];
  // Check local file header signature PK\x03\x04
  if (
    first.byteLength < 4 ||
    first[0] !== 0x50 ||
    first[1] !== 0x4b ||
    first[2] !== 0x03 ||
    first[3] !== 0x04
  ) {
    return false;
  }
  // Check End-of-Central-Directory signature PK\x05\x06 near the tail
  const tail = last.subarray(Math.max(0, last.byteLength - 65560));
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (
      tail[i] === 0x50 &&
      tail[i + 1] === 0x4b &&
      tail[i + 2] === 0x05 &&
      tail[i + 3] === 0x06
    ) {
      return true;
    }
  }
  return false;
}

async function fetchVerifiedChunk(
  start: number,
  end: number,
): Promise<{ bytes: Uint8Array; totalSize: number }> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${CHUNK_API_PATH}?start=${start}&end=${end}`, {
        cache: 'no-store',
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const totalHeader = Number(res.headers.get('x-total-size') || 0);
      const buf = new Uint8Array(await res.arrayBuffer());
      const expectedTotal = totalHeader > 0 ? totalHeader : buf.byteLength;
      const expectedChunkLen =
        Math.min(end, expectedTotal - 1) - start + 1;
      if (expectedTotal > 0 && buf.byteLength !== expectedChunkLen) {
        throw new Error(
          `Incomplete chunk (${buf.byteLength} vs ${expectedChunkLen} bytes)`,
        );
      }
      return { bytes: buf, totalSize: expectedTotal };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('Chunk download failed');
}

export default function DownloadAgentPage() {
  const [downloading, setDownloading] = useState(false);
  const [downloadedBytes, setDownloadedBytes] = useState(0);
  const [totalBytes, setTotalBytes] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleVerifiedDownload() {
    if (downloading) return;
    setDownloading(true);
    setErrorMessage(null);
    setStatusMessage('Preparing verified download...');
    setDownloadedBytes(0);
    setTotalBytes(0);

    try {
      const first = await fetchVerifiedChunk(0, CHUNK_SIZE - 1);
      const total = first.totalSize;
      setTotalBytes(total);
      setDownloadedBytes(first.bytes.byteLength);

      const parts: Uint8Array[] = [first.bytes];
      let received = first.bytes.byteLength;

      while (received < total) {
        const end = Math.min(total - 1, received + CHUNK_SIZE - 1);
        setStatusMessage(
          `Downloading verified chunks (${Math.round((received / total) * 100)}%)...`,
        );
        const next = await fetchVerifiedChunk(received, end);
        parts.push(next.bytes);
        received += next.bytes.byteLength;
        setDownloadedBytes(received);
      }

      if (received !== total || !hasValidZipBoundaries(parts)) {
        throw new Error(
          'ZIP integrity check failed. Please retry or use Fast Mirror.',
        );
      }

      setStatusMessage('Saving complete PrintHubLocalAgent-win-x64.zip...');
      const blobParts: BlobPart[] = parts.map(
        (chunk) => chunk.slice().buffer as ArrayBuffer,
      );
      const blob = new Blob(blobParts, { type: 'application/zip' });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = 'PrintHubLocalAgent-win-x64.zip';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
      setStatusMessage(
        `Verified & saved (${(total / (1024 * 1024)).toFixed(1)} MB). Ready to extract!`,
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Download failed. Please try Fast Mirror (GitHub CDN).',
      );
      setStatusMessage(null);
    } finally {
      setDownloading(false);
    }
  }

  const pct =
    totalBytes > 0 ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)) : 0;

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-8">
      <div className="mx-auto max-w-2xl space-y-6">
        <div className="flex items-center justify-between">
          <BrandLogo subtitle="Windows Local Agent" />
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Shopkeeper Login
          </Link>
        </div>

        <div className="rounded-2xl border border-blue-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
              <Monitor className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900">
                Download Print Hub Windows Local Agent
              </h1>
              <p className="mt-1 text-sm text-slate-600">
                Connects your Windows 10/11 USB, LAN, and Wi-Fi printers for instant silent printing and desktop popup alerts.
              </p>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleVerifiedDownload}
              disabled={downloading}
              className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white shadow-sm hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-70"
            >
              {downloading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              {downloading
                ? `Downloading... ${pct}%`
                : 'Download PrintHubLocalAgent-win-x64.zip (70.8 MB)'}
            </button>
            <a
              href={GITHUB_DIRECT_ZIP}
              download="PrintHubLocalAgent-win-x64.zip"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Fast Mirror (GitHub CDN)
            </a>
            <a
              href={GITHUB_RELEASE_PAGE}
              target="_blank"
              rel="noreferrer"
              className="text-xs font-medium text-slate-500 underline hover:text-slate-700"
            >
              Release Notes
            </a>
          </div>

          {(statusMessage || downloading) && (
            <div className="mt-4 rounded-xl border border-blue-100 bg-blue-50/70 p-3 text-xs text-blue-900">
              <div className="flex items-center justify-between font-medium">
                <span>{statusMessage || 'Downloading...'}</span>
                {totalBytes > 0 && (
                  <span>
                    {(downloadedBytes / (1024 * 1024)).toFixed(1)} /{' '}
                    {(totalBytes / (1024 * 1024)).toFixed(1)} MB
                  </span>
                )}
              </div>
              {totalBytes > 0 && (
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-blue-200">
                  <div
                    className="h-full rounded-full bg-blue-600 transition-all duration-200"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              )}
            </div>
          )}

          {errorMessage && (
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          <div className="mt-6 space-y-2.5 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
            <p className="font-bold uppercase tracking-wide text-slate-500">
              4-Step Setup on Windows PC
            </p>
            <p className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <span>
                <strong>1. Extract ZIP:</strong> Right-click{' '}
                <code>PrintHubLocalAgent-win-x64.zip</code> → <strong>Extract All</strong> into a folder (for example{' '}
                <code>C:\PrintHubAgent</code>).
              </span>
            </p>
            <p className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <span>
                <strong>2. Run App:</strong> Double-click{' '}
                <code>PrintHubLocalAgent.exe</code> (if Windows SmartScreen prompts, click <strong>More info → Run anyway</strong>).
              </span>
            </p>
            <p className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <span>
                <strong>3. Pair Shop:</strong> Sign in to your{' '}
                <Link href="/dashboard" className="font-semibold text-blue-600 hover:underline">
                  Shop Dashboard → Printer Management
                </Link>
                , click <strong>Generate Pairing Code</strong>, and paste the 8-character code into the Windows Agent.
              </span>
            </p>
            <p className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <span>
                <strong>4. Auto-Start Enabled:</strong> Keep{' '}
                <strong>Run automatically in background on Windows startup</strong> checked so new print orders start printing right away.
              </span>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
