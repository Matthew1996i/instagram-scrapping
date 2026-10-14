import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppModule } from '../src/app.module';
import { ReadDatabaseService } from '../src/read-database.service';
import { RegistrationDatabaseService } from '../src/registration-database.service';
import { ProfileSubscriptionsService } from '../src/profile-subscriptions.service';
import { MonitoringReadService } from '../src/monitoring-read.service';
import { RegistrationsController } from '../src/registrations.controller';
import type { IdentityRequest } from '../src/identity.guard';

test('read-only API rejects every subscription mutation before reaching the database', async () => {
  const key = process.env.API_KEY, mode = process.env.API_READ_ONLY;
  process.env.API_KEY = 'readonly-boundary-test'; process.env.API_READ_ONLY = 'true';
  const controller = new RegistrationsController({} as never, {} as never);
  const request = { identity: { workspace: { id: 'workspace' } } } as IdentityRequest;
  try {
    await assert.rejects(controller.save(request, { username: 'alice', enabled: true }, process.env.API_KEY), { status: 403 });
    await assert.rejects(controller.save(request, { username: 'alice', enabled: false }, process.env.API_KEY), { status: 403 });
    await assert.rejects(controller.remove(request, 'alice', process.env.API_KEY), { status: 403 });
    await assert.rejects(controller.correctUsername(request, 'alice', { username: 'alice.new' }, process.env.API_KEY), { status: 403 });
  } finally {
    if (key === undefined) delete process.env.API_KEY; else process.env.API_KEY = key;
    if (mode === undefined) delete process.env.API_READ_ONLY; else process.env.API_READ_ONLY = mode;
  }
});

test('API wires a separate reader and profile subscription lifecycle without a scraper', () => {
  const providers = Reflect.getMetadata('providers', AppModule);
  assert.ok(providers.includes(ReadDatabaseService));
  assert.ok(providers.includes(RegistrationDatabaseService));
  assert.ok(providers.includes(ProfileSubscriptionsService));
  const monitoring = providers.find((provider: { provide?: unknown }) => provider?.provide === MonitoringReadService);
  assert.deepEqual(monitoring.inject, [ReadDatabaseService, RegistrationDatabaseService]);
});
