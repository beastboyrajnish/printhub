import { NextRequest, NextResponse } from 'next/server';

const UPSTREAM_API =
  process.env.API_PROXY_TARGET || 'https://printhub-api-u122.onrender.com';

async function forward(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  const incomingUrl = new URL(req.url);
  const targetUrl = `${UPSTREAM_API.replace(/\/$/, '')}/${path.join('/')}${incomingUrl.search}`;

  const headers = new Headers();
  const forwardHeaderNames = ['authorization', 'content-type', 'accept'];
  for (const name of forwardHeaderNames) {
    const val = req.headers.get(name);
    if (val) headers.set(name, val);
  }

  const hasBody = !['GET', 'HEAD'].includes(req.method.toUpperCase());
  const body = hasBody ? await req.arrayBuffer() : undefined;

  let upstreamRes: Response | null = null;
  let lastError: unknown = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(targetUrl, {
        method: req.method,
        headers,
        body: body ? body.slice(0) : undefined,
        redirect: 'manual',
      });
      if ([502, 503, 504].includes(res.status) && attempt === 0) {
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }
      upstreamRes = res;
      break;
    } catch (err) {
      lastError = err;
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
  }

  if (!upstreamRes) {
    return NextResponse.json(
      {
        message:
          lastError instanceof Error
            ? `Backend server is waking up (${lastError.message}). Please try again in a few seconds.`
            : 'Backend server is waking up. Please try again in a few seconds.',
      },
      { status: 502 },
    );
  }

  const resHeaders = new Headers();
  const contentType = upstreamRes.headers.get('content-type');
  if (contentType) resHeaders.set('content-type', contentType);
  const cacheControl = upstreamRes.headers.get('cache-control');
  if (cacheControl) resHeaders.set('cache-control', cacheControl);
  const contentDisposition = upstreamRes.headers.get('content-disposition');
  if (contentDisposition) {
    resHeaders.set('content-disposition', contentDisposition);
  }

  const resBody = await upstreamRes.arrayBuffer();
  return new NextResponse(resBody, {
    status: upstreamRes.status,
    headers: resHeaders,
  });
}

export const GET = forward;
export const POST = forward;
export const PUT = forward;
export const PATCH = forward;
export const DELETE = forward;
export const OPTIONS = forward;
