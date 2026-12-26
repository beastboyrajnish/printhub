const GITHUB_RELEASE_ZIP =
  process.env.WINDOWS_AGENT_UPSTREAM_URL ||
  'https://github.com/beastboyrajnish/printhub/releases/download/windows-agent-latest/PrintHubLocalAgent-win-x64.zip';

const CHUNK_BYTES = 16 * 1024 * 1024; // 16 MiB per upstream range fetch

type FixedLengthStreamCtor = new (expectedLength: number) => {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
};

function getFixedLengthStreamCtor(): FixedLengthStreamCtor | undefined {
  return (globalThis as { FixedLengthStream?: FixedLengthStreamCtor })
    .FixedLengthStream;
}

function parseTotalSizeFromContentRange(header: string | null): number | null {
  if (!header) return null;
  const slashIdx = header.lastIndexOf('/');
  if (slashIdx === -1) return null;
  const total = Number(header.slice(slashIdx + 1));
  return Number.isFinite(total) && total > 0 ? total : null;
}

function buildDownloadHeaders(
  totalLength: number | null,
  extra?: Record<string, string>,
): Headers {
  const headers = new Headers();
  headers.set('Content-Type', 'application/zip');
  headers.set(
    'Content-Disposition',
    'attachment; filename="PrintHubLocalAgent-win-x64.zip"',
  );
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  if (totalLength && totalLength > 0) {
    headers.set('Content-Length', String(totalLength));
  }
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      headers.set(k, v);
    }
  }
  return headers;
}

async function fetchUpstreamChunk(url: string, start: number, end: number) {
  let lastStatus = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, {
      redirect: 'follow',
      headers: {
        'User-Agent': 'PrintHub-Web-Downloader/1.0',
        'Accept-Encoding': 'identity',
        Range: `bytes=${start}-${end}`,
      },
    });
    lastStatus = res.status;
    if ((res.status === 206 || res.status === 200) && res.body) {
      return res;
    }
  }
  throw new Error(`Upstream range request failed (${lastStatus})`);
}

async function pipeReadableIntoWriter(
  readable: ReadableStream<Uint8Array>,
  writer: WritableStreamDefaultWriter<Uint8Array>,
) {
  const reader = readable.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        await writer.write(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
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
    const len = Number(probe.headers.get('content-length') || 0) || null;
    return new Response(null, {
      status: probe.ok ? 200 : 302,
      headers: probe.ok
        ? buildDownloadHeaders(len)
        : new Headers({ Location: GITHUB_RELEASE_ZIP }),
    });
  } catch {
    return Response.redirect(GITHUB_RELEASE_ZIP, 302);
  }
}

export async function GET(request: Request) {
  const incomingRange = request.headers.get('range');

  try {
    // Pass through explicit browser Range requests for pause/resume support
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
        const len = Number(ranged.headers.get('content-length') || 0) || null;
        const extra: Record<string, string> = {};
        const cr = ranged.headers.get('content-range');
        if (cr) extra['Content-Range'] = cr;
        return new Response(ranged.body, {
          status: ranged.status,
          headers: buildDownloadHeaders(len, extra),
        });
      }
    }

    // Fetch first 16 MiB chunk to resolve final CDN URL and exact archive size
    const firstChunk = await fetchUpstreamChunk(
      GITHUB_RELEASE_ZIP,
      0,
      CHUNK_BYTES - 1,
    );
    const totalSize =
      parseTotalSizeFromContentRange(firstChunk.headers.get('content-range')) ??
      (Number(firstChunk.headers.get('content-length') || 0) || null);

    // If upstream ignored Range or file fits in a single chunk, stream directly
    if (
      firstChunk.status === 200 ||
      !totalSize ||
      totalSize <= CHUNK_BYTES
    ) {
      const headers = buildDownloadHeaders(totalSize);
      const FixedLengthStream = getFixedLengthStreamCtor();
      if (FixedLengthStream && totalSize) {
        const fls = new FixedLengthStream(totalSize);
        void firstChunk.body!.pipeTo(fls.writable).catch(() => {});
        return new Response(fls.readable, { status: 200, headers });
      }
      return new Response(firstChunk.body, { status: 200, headers });
    }

    const resolvedUrl = firstChunk.url || GITHUB_RELEASE_ZIP;
    const headers = buildDownloadHeaders(totalSize);
    const FixedLengthStream = getFixedLengthStreamCtor();
    const streamBridge = FixedLengthStream
      ? new FixedLengthStream(totalSize)
      : new TransformStream<Uint8Array, Uint8Array>();

    void (async () => {
      const writer = streamBridge.writable.getWriter();
      try {
        await pipeReadableIntoWriter(firstChunk.body!, writer);
        for (let offset = CHUNK_BYTES; offset < totalSize; offset += CHUNK_BYTES) {
          const end = Math.min(totalSize - 1, offset + CHUNK_BYTES - 1);
          const partRes = await fetchUpstreamChunk(resolvedUrl, offset, end);
          await pipeReadableIntoWriter(partRes.body!, writer);
        }
        await writer.close();
      } catch (err) {
        try {
          await writer.abort(err);
        } catch {
          // ignore close/abort error
        }
      }
    })();

    return new Response(streamBridge.readable, {
      status: 200,
      headers,
    });
  } catch {
    return Response.redirect(GITHUB_RELEASE_ZIP, 302);
  }
}
