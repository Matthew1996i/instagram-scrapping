export function reportedPostCount(description: string | null): number | null {
  if (!description) return null;
  const match = description.match(/(?:^|[,·\s])(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(?:posts|publicações|publicaciones)\b/i);
  if (!match) return null;
  const value = Number(match[1].replace(/\D/g, ''));
  return Number.isSafeInteger(value) ? value : null;
}

export function metricCollectionDue(capturedAt: string | null | undefined, now = Date.now()): boolean {
  const last = capturedAt ? Date.parse(capturedAt) : NaN;
  return !Number.isFinite(last) || now - last >= 3600_000;
}

export function dedicatedMetricFilter(username: string) {
  return { username, source: { $exists: false } };
}

export function visibleMetricFilter(username: string) {
  return { username, $or: [
    { source: { $exists: false } },
    { source: 'instagram', status: 'complete', followers: { $gte: 0 } },
  ] };
}

export function nextMetricAt(capturedAt: string | null | undefined, now = Date.now()): string {
  const last = capturedAt ? Date.parse(capturedAt) : NaN;
  return new Date(Number.isFinite(last) ? last + 3600_000 : now).toISOString();
}
