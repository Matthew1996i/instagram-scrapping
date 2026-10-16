export function performanceRatio(numerator: number | null | undefined, denominator: number | null | undefined, scale = 1): number | null {
  if (numerator == null || denominator == null || !Number.isFinite(numerator) || !Number.isFinite(denominator) || numerator < 0 || denominator <= 0) return null;
  return numerator / denominator * scale;
}
