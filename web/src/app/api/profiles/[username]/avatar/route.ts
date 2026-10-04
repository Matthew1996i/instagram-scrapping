import { listProfiles } from '@/services/profiles/profiles.service';

export async function GET(_request: Request, context: { params: Promise<{ username: string }> }) {
  const { username } = await context.params;
  if (!/^[A-Za-z0-9._]{1,30}$/.test(username)) return new Response(null, { status: 400 });
  try {
    const profiles = await listProfiles();
    const source = profiles.find(profile => profile.username === username)?.snapshot?.imageUrl;
    if (!source) return new Response(null, { status: 404 });
    const url = new URL(source);
    // Only stored Instagram CDN images; never accept arbitrary caller URLs or redirects.
    if (url.protocol !== 'https:' || url.port || url.username || url.password ||
        !/\.(?:fbcdn\.net|cdninstagram\.com)$/.test(url.hostname)) return new Response(null, { status: 404 });
    const upstream = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10000),
      next: { revalidate: 86400 } });
    const type = upstream.headers.get('content-type')?.split(';')[0] || '';
    if (!upstream.ok || !['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(type))
      return new Response(null, { status: 502 });
    const reader = upstream.body?.getReader();
    if (!reader) return new Response(null, { status: 502 });
    const chunks: Uint8Array[] = []; let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 5 * 1024 * 1024) { await reader.cancel(); return new Response(null, { status: 502 }); }
      chunks.push(value);
    }
    const body = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
    return new Response(body, { headers: { 'Content-Type': type,
      'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' } });
  } catch { return new Response(null, { status: 502 }); }
}
