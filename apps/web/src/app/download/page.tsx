import Link from 'next/link';
import { Download, Monitor, CheckCircle2, ArrowLeft } from 'lucide-react';
import { BrandLogo } from '@/components/BrandLogo';

const DIRECT_AGENT_PATH = '/api/download/windows-agent';
const GITHUB_DIRECT_ZIP =
  'https://github.com/beastboyrajnish/printhub/releases/download/windows-agent-latest/PrintHubLocalAgent-win-x64.zip';
const GITHUB_RELEASE_PAGE =
  'https://github.com/beastboyrajnish/printhub/releases/tag/windows-agent-latest';

export default function DownloadAgentPage() {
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
            <a
              href={DIRECT_AGENT_PATH}
              download="PrintHubLocalAgent-win-x64.zip"
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white shadow-sm hover:bg-blue-700"
            >
              <Download className="h-4 w-4" />
              Download PrintHubLocalAgent-win-x64.zip (70.8 MB)
            </a>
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
