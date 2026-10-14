import { test } from 'node:test';
import assert from 'node:assert/strict';
import dayjs from '../src/shared/dayjs';
import { analysisDateDisabled, analysisPickerDate, analysisTimeDisabled, previousAnalysisRange,
  selectedAnalysisDate, validAnalysisRange } from '../src/shared/analysis-range';
import { analysisPresets } from '../src/shared/analysis-presets';

const date = (value: string) => dayjs.tz(value, 'America/Sao_Paulo');
test('calendar blocks days beyond one year in either selection direction', () => {
  const start = date('2025-10-07'), end = date('2026-10-07'), today = date('2026-10-08');
  assert.equal(analysisDateDisabled(end, { from: start }, today), false);
  assert.equal(analysisDateDisabled(start, { from: end }, today), false);
  assert.equal(analysisDateDisabled(date('2025-10-06'), { from: end }, today), true);
  assert.equal(analysisDateDisabled(date('2026-10-08'), { from: start }, today), true);
  assert.equal(analysisDateDisabled(date('2026-10-09'), {}, today), true);
});
test('typed dates and times obey the same anniversary boundary without being clamped', () => {
  const start = date('2025-10-07 12:30:15');
  assert.equal(validAnalysisRange(start, date('2026-10-07 12:30:15')), true);
  assert.equal(validAnalysisRange(start, date('2026-10-07 12:30:16')), false);
  assert.equal(validAnalysisRange(start, date('2025-10-07 12:30:14')), false);
  assert.equal(validAnalysisRange(date('2024-02-29 12:00'), date('2025-02-28 12:00')), true);
  assert.equal(validAnalysisRange(date('2024-02-29 12:00'), date('2025-02-28 12:01')), false);
});
test('time controls block hours, minutes and seconds beyond one year and reversed hours', () => {
  const start = date('2025-10-07 12:30:15');
  const times = analysisTimeDisabled(date('2026-10-07'), 'end', { from: start });
  assert.equal(times.disabledHours?.().includes(13), true);
  assert.equal(times.disabledHours?.().includes(12), false);
  assert.equal(times.disabledMinutes?.(12).includes(31), true);
  assert.equal(times.disabledSeconds?.(12, 30).includes(16), true);
  assert.equal(times.disabledSeconds?.(12, 30).includes(15), false);
  const sameDay = analysisTimeDisabled(start, 'end', { from: start });
  assert.equal(sameDay.disabledHours?.().includes(11), true);
});
test('picker preserves selected wall date and hour even when the browser uses another timezone', () => {
  for (const timezone of ['UTC', 'Asia/Tokyo', 'America/Los_Angeles']) {
    const input = dayjs.tz('2026-10-07 23:45:15', timezone);
    const selected = selectedAnalysisDate(input);
    assert.equal(selected.format('YYYY-MM-DD HH:mm:ss'), '2026-10-07 23:45:15');
    assert.equal(selected.toISOString(), '2026-10-08T02:45:15.000Z');
    assert.equal(analysisPickerDate(selected).format('YYYY-MM-DD HH:mm:ss'), '2026-10-07 23:45:15');
  }
});
test('comparison covers the exact same duration immediately before the selection', () => {
  const start = date('2026-10-07 09:15'), end = date('2026-10-07 17:45');
  const previous = previousAnalysisRange(start, end);
  assert.equal(previous[1].valueOf(), start.valueOf() - 1);
  assert.equal(previous[1].valueOf() - previous[0].valueOf(), end.valueOf() - start.valueOf());
});
test('shortcuts include six months and one year, keeping whole days and the maximum', () => {
  for (const today of ['2026-10-07', '2026-05-30', '2025-02-28', '2024-02-29']) {
    const presets = analysisPresets(date(today));
    assert.deepEqual(presets.map(item => item.label), ['7 dias', '30 dias', '1 mês', '2 meses', '3 meses', '6 meses', '1 ano']);
    for (const { value: [start, end] } of presets) {
      assert.equal(validAnalysisRange(start, end), true);
      assert.equal(start.format('HH:mm:ss'), '00:00:00');
      assert.equal(end.format('HH:mm:ss'), '23:59:59');
    }
  }
});
