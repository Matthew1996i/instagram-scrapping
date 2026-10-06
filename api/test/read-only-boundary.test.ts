import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { AppController } from '../src/app.controller';
import { AppModule } from '../src/app.module';
import { ReadDatabaseService } from '../src/read-database.service';

test('every exposed API route is a read operation', () => {
  const routes = Object.getOwnPropertyNames(AppController.prototype)
    .filter(name => name !== 'constructor' && Reflect.hasOwnMetadata(PATH_METADATA, AppController.prototype[name as keyof AppController]));
  assert(routes.length > 10);
  for (const name of routes) assert.equal(
    Reflect.getMetadata(METHOD_METADATA, AppController.prototype[name as keyof AppController]),
    RequestMethod.GET, name,
  );
});

test('the API initializes only its reader and query provider', () => {
  const providers = Reflect.getMetadata('providers', AppModule);
  assert.equal(providers.length, 2);
  assert.equal(providers[0], ReadDatabaseService);
  assert.deepEqual(providers[1].inject, [ReadDatabaseService]);
});
