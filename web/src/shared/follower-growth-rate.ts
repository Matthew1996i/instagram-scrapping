/** Estimate an opening balance only for a period ending now; historic totals are not supplied by Meta. */
export function followerGrowthRate(followers: number | null, net: number | null, periodEnd: number, now = Date.now()): number | null {
  if (followers === null || net === null || !Number.isFinite(followers) || !Number.isFinite(net) || followers < 0 || periodEnd < now) return null;
  const openingBalance = followers - net;
  return openingBalance > 0 ? net / openingBalance * 100 : null;
}
