export type MapCity = { value: number; location: { city: string; state: string } | null };
export const normalizeMapName = (name: string) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
const assets = new Map<string, unknown>();
export async function loadMapAsset(json: boolean, path: string, signal: AbortSignal) {
  if (assets.has(path)) return assets.get(path);
  const response = await fetch(path, { signal, cache: 'force-cache' });
  if (!response.ok) throw new Error('Mapa indisponível.');
  const content: unknown = json ? await response.json() : await response.text();
  assets.set(path, content);
  return content;
}
export function cityMapCounts(cities: MapCity[], state: string | null) {
  const result = new Map<string, number>();
  for (const row of cities) if (row.location?.state === state) {
    const key = normalizeMapName(row.location.city);
    result.set(key, (result.get(key) || 0) + row.value);
  }
  return result;
}
