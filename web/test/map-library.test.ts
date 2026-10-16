import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cityMapCounts } from '../src/services/geography/map-library.client';
import { stateIds } from '../src/services/geography/geography.types';

test('map aggregates only cities in the explored state without mutating table rows', () => {
  const rows = [{ value: 3, location: { city: 'São Paulo', state: 'SP' } }, { value: 2, location: { city: 'Sao Paulo', state: 'SP' } }, { value: 8, location: { city: 'Rio de Janeiro', state: 'RJ' } }, { value: 7, location: null }];
  const original = JSON.stringify(rows);
  assert.deepEqual([...cityMapCounts(rows, 'SP')], [['sao paulo', 5]]);
  assert.equal(JSON.stringify(rows), original);
});
test('bundled map has matched municipality paths and metadata for all states', () => {
  for (const state of Object.keys(stateIds)) {
    const base = new URL(`../public/vendor/mapa-brasil/maps/`, import.meta.url);
    const rows = JSON.parse(readFileSync(new URL(`json/municipios/${state.toLowerCase()}_municipios.json`, base), 'utf8')) as { CD_GEOCMU: string; NM_MUNICIP: string }[];
    const svg = readFileSync(new URL(`svg/low/municipios/${state.toLowerCase()}_municipios.svg`, base), 'utf8');
    assert.equal((svg.match(/<path\b/g) || []).length, rows.length, state);
    assert.ok(rows.every(row => row.CD_GEOCMU.startsWith(stateIds[state]) && row.NM_MUNICIP), state);
  }
});
