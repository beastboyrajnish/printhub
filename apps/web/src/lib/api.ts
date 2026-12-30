export const API_URL =
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

function shouldUseSameOriginProxy(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return (
    /^[a-z0-9-]+-printhub-web\.rajnishkumargupta977\.workers\.dev$/i.test(host) ||
    /^(www\.)?printthub\.in$/i.test(host)
  );
}

function getRuntimeApiBase(): string {
  if (shouldUseSameOriginProxy()) {
    return '/api/proxy';
  }
  return API_URL;
}

export function resolveApiAssetUrl(url?: string | null): string | null {
  if (!url) return null;
  if (shouldUseSameOriginProxy() && /^https?:\/\//i.test(url)) {
    try {
      const parsed = new URL(url);
      if (parsed.origin !== window.location.origin) {
        return `/api/proxy${parsed.pathname}${parsed.search}`;
      }
    } catch {
      return url;
    }
  }
  return url;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit & { token?: string } = {},
): Promise<T> {
  const { token, headers, ...rest } = options;
  const mergedHeaders: Record<string, string> = {
    ...(headers as Record<string, string>),
  };

  if (token) {
    mergedHeaders.Authorization = `Bearer ${token}`;
  }
  if (!(rest.body instanceof FormData) && !mergedHeaders['Content-Type']) {
    mergedHeaders['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${getRuntimeApiBase()}${path}`, {
    ...rest,
    headers: mergedHeaders,
    cache: 'no-store',
  });

  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      msg = data.message || data.error || msg;
      if (Array.isArray(msg)) msg = msg.join(', ');
    } catch {
      // ignore non-json error body
    }
    throw new ApiError(msg, res.status);
  }

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export function getStoredAuth(): {
  accessToken: string;
  user: {
    id: string;
    email: string;
    fullName: string;
    role: 'shopkeeper' | 'staff' | 'admin';
    shopId: string | null;
    permissions: Record<string, boolean>;
  };
} | null {
  if (typeof window === 'undefined') return null;
  const raw = localStorage.getItem('printhub_auth');
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function setStoredAuth(data: unknown): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem('printhub_auth', JSON.stringify(data));
}

export function clearStoredAuth(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem('printhub_auth');
}
