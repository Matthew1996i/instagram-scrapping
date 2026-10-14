import { test } from 'node:test';
import assert from 'node:assert/strict';
import dayjs from '../src/shared/dayjs';
import { readAnalysisSearch, writeAnalysisSearch } from '../src/shared/analysis-search';

const fallback: [dayjs.Dayjs, dayjs.Dayjs] = [dayjs('2026-10-01T03:00:00Z'), dayjs('2026-10-08T02:59:59Z')];
test('URL filters restore exact hours and unit while preserving other search params', () => {
  const original = new URLSearchParams('profile=ipr.blefaroplastia');
  const chosen: [dayjs.Dayjs, dayjs.Dayjs] = [dayjs('2026-10-07T02:40:15Z'), dayjs('2026-10-07T04:05:30Z')];
  const search = writeAnalysisSearch(original, chosen, 'ipr__campinas');
  const restored = readAnalysisSearch(search, fallback);
  assert.equal(restored.range[0].format('DD/MM/YYYY HH:mm:ss'), '06/10/2026 23:40:15');
  assert.deepEqual(restored.range.map(date => date.toISOString()), chosen.map(date => date.toISOString()));
  assert.equal(restored.unit, 'ipr__campinas'); assert.equal(search.get('profile'), 'ipr.blefaroplastia');
  assert.equal(writeAnalysisSearch(search, chosen, '').has('unit'), false);
});
test('invalid URL periods cannot bypass the yearly calendar limit', () => {
  for (const query of ['from=bad&to=bad', 'from=2025-10-01T03:00:00Z&to=2026-10-01T03:00:01Z',
    'from=2026-10-01T03:00:00&to=2026-10-02T03:00:00', 'from=2026-10-02T03:00:00Z&to=2026-10-01T03:00:00Z']) {
    assert.strictEqual(readAnalysisSearch(new URLSearchParams(query), fallback).range, fallback);
  }
});
