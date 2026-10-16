import { cookies } from 'next/headers';
import { NextRequest } from 'next/server';
import { sessionToken } from '@/core/auth/session';
export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest) {
  const resource = request.nextUrl.searchParams.get('resource');
  if (!resource || !['profile', 'insights', 'demographics', 'stories', 'comments', 'comment-sentiment'].includes(resource)) return Response.json({ message: 'Consulta inválida.' }, { status: 400 });
  const token = await sessionToken(), key = process.env.API_KEY;
  if (!token || !key) return Response.json({ message: 'Entre novamente para consultar as métricas.' }, { status: 401 });
  const parameters = new URLSearchParams(request.nextUrl.searchParams); parameters.delete('resource');
  try {
    const upstream = await fetch(`${process.env.INSTAGRAM_API_URL || 'http://127.0.0.1:3000'}/instagram-official/${resource}?${parameters}`, {
      headers: { 'x-workspace-id': (await cookies()).get('radar_workspace')?.value || '', authorization: `Bearer ${token}`, 'x-api-key': key },
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(resource === 'comment-sentiment' ? 120_000 : 45_000),
    });
    return new Response(upstream.body, { status: upstream.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  } catch { return Response.json({ message: 'Não foi possível consultar este grupo de métricas.' }, { status: 503 }); }
}
