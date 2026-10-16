import { isImageAssetPath } from '@/core/api/asset-path';
import { cookies } from 'next/headers';
import { NextRequest } from 'next/server';
import { sessionToken } from '@/core/auth/session';
export async function GET(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  const target = `/${path.join('/')}`;
  if (!isImageAssetPath(target)) return new Response(null, { status: 404 });
  const token = await sessionToken(), key = process.env.API_KEY;
  if (!token || !key) return new Response(null, { status: 401 });
  try {
    const upstream = await fetch(`${process.env.INSTAGRAM_API_URL || 'http://127.0.0.1:3000'}${target}${request.nextUrl.search}`, {
      headers: { 'x-workspace-id': (await cookies()).get('radar_workspace')?.value || '', authorization: `Bearer ${token}`, 'x-api-key': key }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15_000),
    });
    if (!upstream.ok) { await upstream.body?.cancel(); return new Response(null, { status: upstream.status }); }
    return new Response(upstream.body, { headers: { 'Content-Type': upstream.headers.get('content-type') || 'image/webp',
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  } catch { return new Response(null, { status: 502 }); }
}
