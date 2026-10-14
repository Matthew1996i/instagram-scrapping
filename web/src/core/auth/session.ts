import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

export const sessionCookie = 'radar_session';
export const iamBase = () => process.env.IAM_URL || 'http://127.0.0.1:3005';
export async function sessionToken() { return (await cookies()).get(sessionCookie)?.value; }
export async function requireSession() {
  const token = await sessionToken();
  if (!token) redirect('/login');
  return token;
}
