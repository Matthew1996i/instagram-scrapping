import 'server-only';
import { cookies } from 'next/headers';
import { requireSession } from '@/core/auth/session';
import { redirect } from 'next/navigation';

export class ApiResponseError extends Error {
  constructor(message: string, readonly reason?: string, readonly monitoring = false, readonly status?: number) { super(message); }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const base = process.env.INSTAGRAM_API_URL || 'http://127.0.0.1:3000';
  const key = process.env.API_KEY;
  if (!key) throw new Error('Configure API_KEY no servidor do painel');
  const token = await requireSession();
  const workspace = (await cookies()).get('radar_workspace')?.value;
  const response = await fetch(`${base}${path}`, {
    ...init, cache: 'no-store',
    headers: { ...init?.headers, ...(workspace ? { 'x-workspace-id': workspace } : {}), 'x-api-key': key, authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  });
  if (response.status === 401) redirect('/login');
  if (!response.ok) { const error = await response.json().catch(() => ({})); throw new ApiResponseError(typeof error.message === 'string' ? error.message : `API retornou ${response.status}`, typeof error.reason === 'string' ? error.reason : undefined, error.monitoring === true, response.status); }
  return response.json() as Promise<T>;
}
