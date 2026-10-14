import { NextRequest, NextResponse } from 'next/server';
export function middleware(request: NextRequest) {
  const publicPaths = ['/login', '/register', '/forgot-password', '/reset-password', '/workspace-invitation'];
  if (!publicPaths.includes(request.nextUrl.pathname) && !request.cookies.get('radar_session')?.value)
    return NextResponse.redirect(new URL('/login', request.url));
  const response = NextResponse.next();
  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}
export const config = { matcher: ['/((?!_next/static|_next/image|branding/|illustrations/|favicon.ico).*)'] };
