import { cookies } from 'next/headers';
import { NextRequest } from 'next/server';
import { sessionToken } from '@/core/auth/session';
export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest) {
  const token = await sessionToken(), key = process.env.API_KEY;
  if (!token || !key) return Response.json({ message: 'Entre novamente para consultar os perfis.' }, { status: 401 });
  try {
    const upstream = await fetch(`${process.env.INSTAGRAM_API_URL || 'http://127.0.0.1:3000'}/monitoring/live`, {
      headers: { 'x-workspace-id': (await cookies()).get('radar_workspace')?.value || '', authorization: `Bearer ${token}`, 'x-api-key': key },
      cache: 'no-store', redirect: 'error', signal: request.signal,
    });
    return new Response(upstream.body, { status: upstream.status, headers: { 'Content-Type': upstream.ok ? 'text/event-stream' : 'application/json',
      'Cache-Control': 'private, no-store', 'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff' } });
  } catch { return Response.json({ message: 'Não foi possível iniciar a atualização dos perfis.' }, { status: 503 }); }
}
