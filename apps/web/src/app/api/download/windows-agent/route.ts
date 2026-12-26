const GITHUB_RELEASE_ZIP =
  process.env.WINDOWS_AGENT_UPSTREAM_URL ||
  'https://github.com/beastboyrajnish/printhub/releases/download/windows-agent-latest/PrintHubLocalAgent-win-x64.zip';

const MAX_CHUNK_BYTES = 16 * 1024 * 1024; // Keep each Worker subrequest well below streaming limits

function parseTotalSizeFromContentRange(header: string | null): number | null {
  if (!header) return null;
  const slashIdx = header.lastIndexOf('/');
  if (slashIdx === -1) return null;
  const total = Number(header.slice(slashIdx + 1));
  return Number.isFinite(total) && total > 0 ? total : null;
}

export async function HEAD() {
  try {
    const probe = await fetch(GITHUB_RELEASE_ZIP, {
      method: 'HEAD',
      redirect: 'follow',
      headers: {
        'User-Agent': 'PrintHub-Web-Downloader/1.0',
        'Accept-Encoding': 'identity',
      },
    });
    const len = probe.headers.get('content-length');
    const headers = new Headers({
      'Content-Type': 'application/zip',
      'Content-Disposition':
        'attachment; filename="PrintHubLocalAgent-win-x64.zip"',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
    });
    if (len) headers.set('Content-Length', len);
    return new Response(null, { status: probe.ok ? 200 : 302, headers });
  } catch {
    return Response.redirect(GITHUB_RELEASE_ZIP, 302);
  }
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const startParam = url.searchParams.get('start');
  const endParam = url.searchParams.get('end');
  const incomingRange = request.headers.get('range');

  // Chunked same-origin endpoint used by /download to verify every byte and never hit Worker stream limits
  if (startParam !== null && endParam !== null) {
    const start = Number(startParam);
    const end = Number(endParam);
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end < start ||
      end - start + 1 > MAX_CHUNK_BYTES
    ) {
      return Response.json(
        { error: 'Invalid chunk byte range requested.' },
        { status: 400 },
      );
    }

    const upstream = await fetch(GITHUB_RELEASE_ZIP, {
      redirect: 'follow',
      headers: {
        'User-Agent': 'PrintHub-Web-Downloader/1.0',
        'Accept-Encoding': 'identity',
        Range: `bytes=${start}-${end}`,
      },
    });

    if ((upstream.status !== 206 && upstream.status !== 200) || !upstream.body) {
      return Response.json(
        { error: `Upstream chunk fetch failed (${upstream.status}).` },
        { status: 502 },
      );
    }

    const totalSize =
      parseTotalSizeFromContentRange(upstream.headers.get('content-range')) ??
      Number(upstream.headers.get('content-length') || 0);

    const headers = new Headers({
      'Content-Type': 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    if (totalSize > 0) {
      headers.set('X-Total-Size', String(totalSize));
    }
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) {
      headers.set('Content-Length', contentLength);
    }

    return new Response(upstream.body, { status: 200, headers });
  }

  // Forward explicit HTTP Range requests (e.g. download managers / resume)
  if (incomingRange) {
    const ranged = await fetch(GITHUB_RELEASE_ZIP, {
      redirect: 'follow',
      headers: {
        'User-Agent': 'PrintHub-Web-Downloader/1.0',
        'Accept-Encoding': 'identity',
        Range: incomingRange,
      },
    });
    if ((ranged.status === 206 || ranged.status === 200) && ranged.body) {
      const headers = new Headers({
        'Content-Type': 'application/zip',
        'Content-Disposition':
          'attachment; filename="PrintHubLocalAgent-win-x64.zip"',
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
      });
      const cr = ranged.headers.get('content-range');
      const cl = ranged.headers.get('content-length');
      if (cr) headers.set('Content-Range', cr);
      if (cl) headers.set('Content-Length', cl);
      return new Response(ranged.body, { status: ranged.status, headers });
    }
  }

  // Direct full-file requests redirect straight to GitHub CDN so full 74 MB downloads with Content-Length without Worker timeout
  return Response.redirect(GITHUB_RELEASE_ZIP, 302);
}
