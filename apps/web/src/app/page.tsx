import Link from 'next/link';
import {
  QrCode,
  ShieldCheck,
  Printer,
  IndianRupee,
  ArrowRight,
  Store,
  FileCheck2,
  Smartphone,
} from 'lucide-react';
import { BrandLogo } from '@/components/BrandLogo';
import { API_URL } from '@/lib/api';

interface PublicShop {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  address: string;
  city: string;
  brand_color: string;
  is_verified: boolean;
  cash_policy: string;
  rate_a4_bw: string;
  rate_a4_color: string;
}

async function getPilotShops(): Promise<PublicShop[]> {
  try {
    const rawBase = process.env.INTERNAL_API_URL || API_URL;
    const baseUrl = rawBase.startsWith('http')
      ? rawBase
      : process.env.API_PROXY_TARGET || 'https://printhub-api-u122.onrender.com';
    const res = await fetch(`${baseUrl}/shops/public`, { cache: 'no-store' });
    if (!res.ok) return [];
    return res.json();
  } catch {
    return [];
  }
}

export default async function HomePage() {
  const shops = await getPilotShops();

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
          <BrandLogo subtitle="QR Printing SaaS" />
          <nav className="flex items-center gap-3 text-sm font-medium">
            <Link
              href="/login"
              className="rounded-lg px-3 py-2 text-slate-700 hover:bg-slate-100"
            >
              Shop Login
            </Link>
            <Link
              href="/register"
              className="rounded-lg bg-blue-600 px-3.5 py-2 text-white shadow-sm hover:bg-blue-700"
            >
              Start 15-Day Free Trial
            </Link>
            <Link
              href="/admin/login"
              className="hidden rounded-lg border border-slate-200 px-3 py-2 text-slate-600 hover:bg-slate-50 sm:inline-flex"
            >
              Admin
            </Link>
          </nav>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="border-b border-slate-200 bg-white">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 py-14 sm:px-6 lg:grid-cols-2 lg:items-center lg:py-20">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700">
                <ShieldCheck className="h-3.5 w-3.5" />
                Zero Customer Fee • Encrypted Auto-Delete Privacy
              </div>
              <h1 className="mt-4 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl lg:text-5xl">
                Scan the shop QR. Print in seconds.
              </h1>
              <p className="mt-4 text-base leading-relaxed text-slate-600 sm:text-lg">
                Print Hub connects walk-in customers with local printing shops. No app
                install, no customer account required—upload PDFs or Aadhaar cards,
                preview exact prices set by the shop, pay via UPI or cash, and collect
                your prints at the counter.
              </p>

              <div className="mt-7 flex flex-wrap gap-3">
                <a
                  href="#pilot-shops"
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-blue-700"
                >
                  Open a Pilot Shop QR
                  <ArrowRight className="h-4 w-4" />
                </a>
                <Link
                  href="/register"
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50"
                >
                  Register Your Print Shop (₹199/mo)
                </Link>
              </div>

              <div className="mt-8 grid grid-cols-3 gap-4 border-t border-slate-100 pt-6 text-sm">
                <div>
                  <p className="font-bold text-slate-900">₹0</p>
                  <p className="text-slate-500">Customer platform fee</p>
                </div>
                <div>
                  <p className="font-bold text-slate-900">15 Days</p>
                  <p className="text-slate-500">Free shopkeeper trial</p>
                </div>
                <div>
                  <p className="font-bold text-slate-900">₹199/mo</p>
                  <p className="text-slate-500">Zero order commission</p>
                </div>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-5">
                <QrCode className="h-7 w-7 text-blue-600" />
                <h3 className="mt-3 font-semibold text-slate-900">
                  1. Scan Shop QR
                </h3>
                <p className="mt-1 text-sm text-slate-600">
                  Each shop gets a unique QR code and URL with live rates and services.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-5">
                <FileCheck2 className="h-7 w-7 text-blue-600" />
                <h3 className="mt-3 font-semibold text-slate-900">
                  2. Quick Print & Aadhaar
                </h3>
                <p className="mt-1 text-sm text-slate-600">
                  Rotate, crop, reorder PDF pages, or arrange Aadhaar front & back on
                  one A4 sheet.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-5">
                <IndianRupee className="h-7 w-7 text-blue-600" />
                <h3 className="mt-3 font-semibold text-slate-900">
                  3. Direct UPI or Cash
                </h3>
                <p className="mt-1 text-sm text-slate-600">
                  Pay directly to the shopkeeper&apos;s UPI QR with manual shopkeeper
                  verification.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-5">
                <Printer className="h-7 w-7 text-blue-600" />
                <h3 className="mt-3 font-semibold text-slate-900">
                  4. Windows Print Agent
                </h3>
                <p className="mt-1 text-sm text-slate-600">
                  Dispatches safely to USB, LAN, or Wi-Fi printers—with manual fallback
                  included.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Active Pilot Shops */}
        <section id="pilot-shops" className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
          <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
            <div>
              <h2 className="text-xl font-bold text-slate-900">
                Participating Local Print Shops
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Simulate scanning a shop QR code by opening any active pilot shop below.
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Smartphone className="h-4 w-4 text-blue-600" />
              Walk-in pickup only • No login required for customers
            </div>
          </div>

          {shops.length === 0 ? (
            <div className="mt-6 rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">
              No active shops loaded yet. Start the API server and run the database
              seed, or{' '}
              <Link href="/register" className="font-semibold text-blue-600 underline">
                register a new shop
              </Link>
              .
            </div>
          ) : (
            <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {shops.map((shop) => (
                <Link
                  key={shop.id}
                  href={`/shop/${shop.slug}`}
                  className="group flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-blue-400 hover:shadow"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <div
                          className="flex h-10 w-10 items-center justify-center rounded-lg text-white"
                          style={{ backgroundColor: shop.brand_color || '#2563EB' }}
                        >
                          <Store className="h-5 w-5" />
                        </div>
                        <div>
                          <h3 className="font-semibold text-slate-900 group-hover:text-blue-600">
                            {shop.name}
                          </h3>
                          <p className="text-xs text-slate-500">{shop.city}</p>
                        </div>
                      </div>
                      {shop.is_verified && (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                          Verified
                        </span>
                      )}
                    </div>
                    <p className="mt-3 text-sm text-slate-600 line-clamp-2">
                      {shop.address}
                    </p>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs">
                    <div className="text-slate-600">
                      A4 B&W: <strong className="text-slate-900">₹{shop.rate_a4_bw}</strong>{' '}
                      • Color: <strong className="text-slate-900">₹{shop.rate_a4_color}</strong>
                    </div>
                    <span className="inline-flex items-center gap-1 font-semibold text-blue-600">
                      Open QR <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
