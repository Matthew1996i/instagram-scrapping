import 'server-only';

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const base = process.env.INSTAGRAM_API_URL || 'http://127.0.0.1:3004';
  const key = process.env.API_KEY;
  if (!key) throw new Error('Configure API_KEY no servidor do painel');
  const response = await fetch(`${base}${path}`, {
    ...init, cache: 'no-store',
    headers: { 'x-api-key': key, 'Content-Type': 'application/json', ...init?.headers },
  });
  if (!response.ok) throw new Error(`API retornou ${response.status}`);
  return response.json() as Promise<T>;
}
