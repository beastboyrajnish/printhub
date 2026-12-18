'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { CheckCircle2, Store, ArrowRight } from 'lucide-react';
import { apiFetch, setStoredAuth } from '@/lib/api';
import { BrandLogo } from '@/components/BrandLogo';

export default function RegisterShopPage() {
  const router = useRouter();
  const [form, setForm] = useState({
    shopName: '',
    slug: '',
    address: '',
    city: '',
    contactPhone: '',
    fullName: '',
    email: '',
    password: '',
    upiId: '',
  });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ accessToken: string; user: unknown }>(
        '/auth/register-shop',
        {
          method: 'POST',
          body: JSON.stringify(form),
        },
      );
      setStoredAuth(res);
      router.push('/dashboard?onboarding=1');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-10">
      <div className="mx-auto max-w-4xl">
        <div className="flex items-center justify-between">
          <Link href="/">
            <BrandLogo subtitle="Shopkeeper Onboarding" />
          </Link>
          <Link
            href="/login"
            className="text-sm font-semibold text-blue-600 hover:underline"
          >
            Already registered? Sign in
          </Link>
        </div>

        <div className="mt-8 grid gap-6 lg:grid-cols-5">
          <div className="rounded-2xl border border-blue-200 bg-blue-600 p-6 text-white lg:col-span-2">
            <span className="inline-block rounded-full bg-blue-500 px-3 py-1 text-xs font-semibold">
              Print Hub Shop Plan
            </span>
            <h1 className="mt-4 text-2xl font-bold">
              15-Day Free Trial
            </h1>
            <p className="mt-1 text-sm text-blue-100">
              Then ₹199/month • ₹0 commission on customer print orders.
            </p>
            <ul className="mt-6 space-y-3 text-sm text-blue-50">
              {[
                'Unique shop QR code & customer web link',
                'Aadhaar A4 front/back preset & document editor',
                'Custom pricing rules for B&W, colour & templates',
                'Static UPI QR upload & manual verification workflow',
                'Windows Local Agent + manual print fallback',
              ].map((feat) => (
                <li key={feat} className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-200" />
                  <span>{feat}</span>
                </li>
              ))}
            </ul>
          </div>

          <form
            onSubmit={handleSubmit}
            className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-3"
          >
            <div className="flex items-center gap-2 text-lg font-bold text-slate-900">
              <Store className="h-5 w-5 text-blue-600" />
              Register Your Print Shop
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Shop Name *
                </label>
                <input
                  type="text"
                  required
                  value={form.shopName}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, shopName: e.target.value }))
                  }
                  placeholder="Campus Copy Center"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Custom QR URL Slug (Optional)
                </label>
                <input
                  type="text"
                  value={form.slug}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, slug: e.target.value }))
                  }
                  placeholder="campus-copy-center"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Shop Address *
                </label>
                <input
                  type="text"
                  required
                  value={form.address}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, address: e.target.value }))
                  }
                  placeholder="Shop 12, College Gate 2"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  City
                </label>
                <input
                  type="text"
                  value={form.city}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, city: e.target.value }))
                  }
                  placeholder="Pune"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Owner Full Name *
                </label>
                <input
                  type="text"
                  required
                  value={form.fullName}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, fullName: e.target.value }))
                  }
                  placeholder="Ramesh Kulkarni"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Contact Phone *
                </label>
                <input
                  type="text"
                  required
                  value={form.contactPhone}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, contactPhone: e.target.value }))
                  }
                  placeholder="+91 98765 43210"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Login Email *
                </label>
                <input
                  type="email"
                  required
                  value={form.email}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, email: e.target.value }))
                  }
                  placeholder="owner@shop.com"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Password (min 8 chars) *
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={form.password}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, password: e.target.value }))
                  }
                  placeholder="••••••••"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Shop UPI ID (Optional — you can upload UPI QR image right after login)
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

            {error && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {loading ? 'Creating Shop & 15-Day Trial...' : 'Launch Shop & Start Trial'}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
