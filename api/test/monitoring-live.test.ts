import test from 'node:test';
import assert from 'node:assert/strict';
import { MonitoringLiveService } from '../src/monitoring-live.service';
import type { MonitoringReadService } from '../src/monitoring-read.service';
import type { IdentityRequest } from '../src/identity.guard';
const request = { identity: { workspace: { id: 'workspace' } }, headers: { authorization: 'Bearer test' } } as IdentityRequest;
test('monitoring refresh consults the official service and persists each visible profile without scraping', async () => {
  const prior = globalThis.fetch, key = process.env.OFFICIAL_SERVICE_KEY, calls: URL[] = [];
  process.env.OFFICIAL_SERVICE_KEY = 'internal';
  globalThis.fetch = async (input, options) => {
    calls.push(new URL(String(input)));
    assert.equal((options?.headers as Record<string, string>)['x-workspace-id'], 'workspace');
    return Response.json({ username: 'visible' });
  };
  const reader = { registeredProfiles: async (workspace: unknown) => { assert.equal(workspace, request.identity.workspace); return [{ username: 'visible' }]; } } as unknown as MonitoringReadService;
  const messages: Array<Record<string, unknown>> = [];
  try {
    await new Promise<void>(resolve => new MonitoringLiveService(reader).stream(request).subscribe({ next: value => messages.push(value.data), complete: resolve }));
    assert.equal(calls.length, 1); assert.equal(calls[0].pathname, '/profiles/visible'); assert.equal(calls[0].searchParams.get('persist'), 'true');
    assert.deepEqual(messages.map(value => value.state), ['refreshing', 'updated', 'complete']);
  } finally { globalThis.fetch = prior; if (key === undefined) delete process.env.OFFICIAL_SERVICE_KEY; else process.env.OFFICIAL_SERVICE_KEY = key; }
});
test('a missing Meta authorization is reported without pretending saved metrics were refreshed', async () => {
  const prior = globalThis.fetch, key = process.env.OFFICIAL_SERVICE_KEY;
  process.env.OFFICIAL_SERVICE_KEY = 'internal'; globalThis.fetch = async () => Response.json({ message: 'Habilite Monitoramento' }, { status: 409 });
  const reader = { registeredProfiles: async () => [{ username: 'visible' }] } as unknown as MonitoringReadService;
  const states: string[] = [];
  try {
    await new Promise<void>(resolve => new MonitoringLiveService(reader).stream(request).subscribe({ next: value => states.push(value.data.state), complete: resolve }));
    assert.deepEqual(states, ['refreshing', 'profile_error', 'partial']);
  } finally { globalThis.fetch = prior; if (key === undefined) delete process.env.OFFICIAL_SERVICE_KEY; else process.env.OFFICIAL_SERVICE_KEY = key; }
});
