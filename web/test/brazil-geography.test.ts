import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveBrazilCity } from '../src/shared/geography/resolve-brazil-city';
import map from '../src/shared/geography/brazil-states.json';
test('IBGE matching resolves Meta city labels with state names, abbreviations and accents', () => {
  assert.deepEqual(resolveBrazilCity('Campinas, São Paulo (state)'), { city: 'Campinas', state: 'SP' });
  assert.deepEqual(resolveBrazilCity('Sao Paulo, SP'), { city: 'Sao Paulo', state: 'SP' });
  assert.deepEqual(resolveBrazilCity('Brasília, Distrito Federal'), { city: 'Brasília', state: 'DF' });
});
test('ambiguous or foreign city labels are not assigned to an invented Brazilian state', () => {
  assert.equal(resolveBrazilCity('Santiago'), null);
  assert.equal(resolveBrazilCity('Santiago, Chile'), null);
  assert.equal(resolveBrazilCity('Campinas, Texas'), null);
});
test('Brazil map includes all 27 federative units and valid geometries', () => {
  assert.equal(map.states.length, 27); assert.equal(new Set(map.states.map(state => state.code)).size, 27);
  assert.ok(map.states.every(state => state.path.startsWith('M') && state.path.endsWith('Z')));
});
