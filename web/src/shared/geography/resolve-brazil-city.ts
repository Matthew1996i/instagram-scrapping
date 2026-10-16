import cities from './brazil-cities.json';
import geography from './brazil-states.json';
const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
const states = new Map(geography.states.flatMap(state => [[normalize(state.name), state.code], [normalize(state.code), state.code]]));
const municipalities: Record<string, string[] | undefined> = cities;
export function resolveBrazilCity(label: string): { city: string; state: string } | null {
  const [city, ...qualifiers] = label.split(',').map(part => part.trim());
  const candidates = municipalities[normalize(city)];
  if (!candidates?.length || !qualifiers.length) return null;
  for (const qualifier of qualifiers) {
    const key = normalize(qualifier).replace(/\s*\(state\)$/, '').replace(/^(state of|estado de)\s+/, '');
    const state = states.get(key);
    if (state && candidates.includes(state)) return { city, state };
  }
  if (qualifiers.some(part => ['br', 'brasil', 'brazil'].includes(normalize(part))) && candidates.length === 1)
    return { city, state: candidates[0] };
  return null;
}
