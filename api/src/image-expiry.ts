export function imageExpiry(headers: Headers, now = Date.now()) {
  const maximum = now + 30 * 86400_000;
  const control = headers.get('cache-control') || '';
  if (/\bno-store\b|\bno-cache\b/i.test(control)) return { expiresAt: new Date(now), expirySource: 'upstream' as const };
  const maxAge = /(?:^|,)\s*max-age\s*=\s*"?(\d+)/i.exec(control);
  const age = Number(headers.get('age') || 0);
  const expires = maxAge ? now + Math.max(0, Number(maxAge[1]) - (Number.isFinite(age) ? Math.max(0, age) : 0)) * 1000 : Date.parse(headers.get('expires') || '');
  return Number.isFinite(expires) ? { expiresAt: new Date(Math.min(maximum, Math.max(now, expires))), expirySource: 'upstream' as const }
    : { expiresAt: new Date(maximum), expirySource: 'local' as const };
}
