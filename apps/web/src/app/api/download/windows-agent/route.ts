import { NextResponse } from 'next/server';

const GITHUB_RELEASE_ZIP =
  process.env.WINDOWS_AGENT_UPSTREAM_URL ||
  'https://github.com/beastboyrajnish/printhub/releases/download/windows-agent-latest/PrintHubLocalAgent-win-x64.zip';

export async function GET() {
  try {
    const upstream = await fetch(GITHUB_RELEASE_ZIP, {
      redirect: 'follow',
      headers: {
        'User-Agent': 'PrintHub-Web-Downloader/1.0',
      },
    });

    if (!upstream.ok || !upstream.body) {
      return NextResponse.redirect(GITHUB_RELEASE_ZIP, 302);
    }

    const headers = new Headers();
    headers.set('Content-Type', 'application/zip');
    headers.set(
      'Content-Disposition',
      'attachment; filename="PrintHubLocalAgent-win-x64.zip"',
    );
    const len = upstream.headers.get('content-length');
    if (len) {
      headers.set('Content-Length', len);
    }
    headers.set('Cache-Control', 'public, max-age=300');

    // Stream directly without buffering in Worker memory
    return new NextResponse(upstream.body, {
      status: 200,
      headers,
    });
  } catch {
    return NextResponse.redirect(GITHUB_RELEASE_ZIP, 302);
  }
}
