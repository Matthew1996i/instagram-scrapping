import { readFileSync } from 'node:fs';
import { Client } from 'pg';
import { MongoClient } from 'mongodb';
import { parse } from 'dotenv';
import { ensureMongoIndexes, projectCapture } from '../src/mongo-projection';
import type { CaptureEvent } from '../src/capture-journal';
import { captureHash } from '../src/capture-deduplication';

async function main() {
  const databaseName = process.argv[2];
  if (!/^instagram(?:_migration_test)?$/.test(databaseName || ''))
    throw new Error('Expected instagram or instagram_migration_test database name');
  const env = parse(readFileSync('/Volumes/Portatil/Code/Projects/instagram-api/.env'));
  const pg = new Client({ host: '127.0.0.1', port: Number(env.POSTGRES_PORT),
    database: env.POSTGRES_DB, user: env.POSTGRES_USER, password: env.POSTGRES_PASSWORD });
  const mongo = new MongoClient(`mongodb://instagram:${encodeURIComponent(env.MONGO_PASSWORD)}@127.0.0.1:27017/?authSource=admin`,
    { maxPoolSize: 3 });
  try {
    await Promise.all([pg.connect(), mongo.connect()]);
    const db = mongo.db(databaseName);
    await ensureMongoIndexes(db);
    const [geography, countries, feed, accountMonitors, termMonitors, oldJobs] = await Promise.all([
      pg.query('SELECT * FROM geographic_settings LIMIT 1'),
      pg.query('SELECT code FROM countries WHERE allow_collection'),
      pg.query('SELECT * FROM feed_monitor LIMIT 1'),
      pg.query('SELECT * FROM monitored_accounts'),
      pg.query('SELECT * FROM monitored_terms'),
      pg.query('SELECT * FROM collection_jobs'),
    ]);
    const geo = geography.rows[0];
    if (geo) await db.collection('settings').replaceOne({ _id: 'geography' }, {
      _id: 'geography', enabled: geo.enabled, collectUnconfirmed: geo.collect_unconfirmed,
      appliesFrom: geo.applies_from.toISOString(), allowedCountries: countries.rows.map(row => row.code),
    }, { upsert: true });
    const oldFeed = feed.rows[0];
    if (oldFeed) await db.collection('monitors').replaceOne({ _id: 'feed' }, {
      _id: 'feed', id: 'feed', kind: 'feed', enabled: oldFeed.enabled,
      interval_seconds: oldFeed.interval_seconds, item_limit: oldFeed.item_limit,
      next_run_at: oldFeed.next_run_at.toISOString(), updated_at: new Date().toISOString(),
    }, { upsert: true });
    for (const row of accountMonitors.rows) await db.collection('monitors').replaceOne({ _id: `profile:${row.username}` }, {
      _id: `profile:${row.username}`, id: row.id, kind: 'profile', username: row.username,
      instagram_id: row.account_id, enabled: row.enabled,
      interval_seconds: row.interval_seconds, item_limit: row.item_limit,
      next_run_at: row.next_run_at.toISOString(), url: row.url,
      created_at: row.created_at.toISOString(), updated_at: row.updated_at.toISOString(),
    }, { upsert: true });
    for (const row of termMonitors.rows) await db.collection('monitors').replaceOne({ _id: `term:${row.normalized_term}` }, {
      _id: `term:${row.normalized_term}`, id: row.id, kind: 'term', term: row.term,
      normalized_term: row.normalized_term, enabled: row.enabled, scope: row.scope,
      search_type: row.search_type, interval_seconds: row.interval_seconds, item_limit: row.item_limit,
      next_run_at: row.next_run_at.toISOString(), url: row.url,
      created_at: row.created_at.toISOString(), updated_at: row.updated_at.toISOString(),
      last_scanned_at: row.last_scanned_at?.toISOString() ?? null,
      last_search_status: row.last_search_status, last_search_error: row.last_search_error,
    }, { upsert: true });
    const result = await pg.query('SELECT id,kind,source,captured_at,payload FROM capture_events ORDER BY captured_at,id');
    for (const row of result.rows) {
      const event: CaptureEvent = { id: row.id, kind: row.kind, source: row.source,
        capturedAt: row.captured_at.toISOString(), payload: row.payload };
      await projectCapture(db, event);
      await db.collection('capture_receipts').updateOne({ _id: row.id }, { $setOnInsert: {
        kind: row.kind, source: row.source, hash: captureHash(row.payload), firstCapturedAt: event.capturedAt,
      } }, { upsert: true });
    }
    for (const row of oldJobs.rows) await db.collection('jobs').replaceOne({ _id: row.id }, {
      _id: row.id, id: row.id, kind: row.kind, target: row.target, item_limit: row.item_limit,
      dedupe_key: row.dedupe_key, state: row.state === 'running' ? 'queued' : row.state,
      attempts: row.attempts, max_attempts: row.max_attempts,
      available_at: row.state === 'running' ? new Date().toISOString() : row.available_at.toISOString(),
      lease_until: null, owner: null, priority: row.kind === 'profile' || row.kind === 'term' ? 1
        : row.kind === 'feed' ? 3 : 10,
      result: row.result, last_error: row.last_error, request_id: row.request_id,
      created_at: row.created_at.toISOString(), updated_at: row.updated_at.toISOString(),
    }, { upsert: true });
    const [posts, comments, likes, receipts] = await Promise.all([
      db.collection('posts').countDocuments(), db.collection('comments').countDocuments(),
      db.collection('likes').countDocuments(), db.collection('capture_receipts').countDocuments(),
    ]);
    console.log(JSON.stringify({ databaseName, events: result.rowCount, posts, comments, likes, receipts }));
  } finally { await Promise.allSettled([pg.end(), mongo.close()]); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
