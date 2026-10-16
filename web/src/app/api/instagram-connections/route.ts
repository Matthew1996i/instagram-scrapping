import { cookies } from 'next/headers';
import { NextRequest } from 'next/server';
import { sessionToken } from '@/core/auth/session';
export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest) {
  const token = await sessionToken(), key = process.env.API_KEY;
  if (!token || !key) return Response.json({ message: 'Entre novamente para consultar suas contas.' }, { status: 401 });
  try {
    const upstream = await fetch(`${process.env.INSTAGRAM_API_URL || 'http://127.0.0.1:3000'}/connections/instagram`, {
      headers: { authorization: `Bearer ${token}`, 'x-api-key': key, 'x-workspace-id': (await cookies()).get('radar_workspace')?.value || '' },
      cache: 'no-store', redirect: 'error', signal: AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]),
    });
    return new Response(upstream.body, { status: upstream.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  } catch { return Response.json({ message: 'Não foi possível carregar suas contas salvas.' }, { status: 503 }); }
}
