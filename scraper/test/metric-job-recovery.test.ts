import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recoverMetricJobs } from '../src/metric-job-recovery';

test('recovery keeps a future retry deadline even when attempts reached the limit', async () => {
  const now = '2026-10-08T09:00:00Z';
  const future = '2026-10-09T00:00:00Z';
  const rows = [
    { _id: 'paused', target: 'clinic', kind: 'metrics', state: 'queued', attempts: 5, available_at: future },
    { _id: 'due', target: 'clinic', kind: 'metrics', state: 'queued', attempts: 5, available_at: now },
  ];
  const updates: string[] = [];
  const matches = (row: any, clause: any) => Object.entries(clause).every(([key, value]: [string, any]) =>
    typeof value === 'object' ? ('$gte' in value ? row[key] >= value.$gte : '$lte' in value ? row[key] <= value.$lte : false)
      : row[key] === value);
  const database = { collection: (name: string) => name === 'jobs' ? {
    find: (filter: any) => ({ sort: () => ({ limit: () => ({ toArray: async () => rows.filter(row =>
      filter.$or.some((clause: any) => matches(row, clause))) }) }) }),
    updateOne: async (filter: any) => { updates.push(filter._id); return { modifiedCount: 1 }; },
  } : { find: () => ({ toArray: async () => [{ username: 'clinic' }] }) } };
  assert.equal(await recoverMetricJobs(database as any, 5, now), 1);
  assert.deepEqual(updates, ['due']);
});
