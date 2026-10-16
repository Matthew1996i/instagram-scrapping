import { ApiResponseError } from '@/core/api/client';
import { knownConnectionFailure } from '@/shared/connection-feedback';
import { NextRequest, NextResponse } from 'next/server';
import { completeConnection } from '@/services/connections/connections.service';
import { unstable_rethrow } from 'next/navigation';

export async function GET(request: NextRequest) {
  let success = false, monitoring = false, reason = 'authorization_failed';
  const state = request.nextUrl.searchParams.get('state');
  if (state) try {
    const result = await completeConnection({ state, code: request.nextUrl.searchParams.get('code') || undefined,
      error: request.nextUrl.searchParams.get('error') || undefined }); success = true; monitoring = result.monitoring === true;
  } catch (error) { unstable_rethrow(error); if (error instanceof ApiResponseError) { monitoring = error.monitoring; reason = knownConnectionFailure(error.reason); } }
  const target = new URL(monitoring ? '/monitoring' : '/', request.url);
  target.searchParams.set('connection', success ? monitoring ? 'monitoring' : 'success' : 'error');
  if (!success) target.searchParams.set('reason', reason);
  const response = NextResponse.redirect(target);
  response.headers.set('Cache-Control', 'no-store'); response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}
