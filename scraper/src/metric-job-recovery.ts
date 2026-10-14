import type { Document } from 'mongodb';
import type { MongoDatabaseService } from './database.mongo.service';

/** Requeue interrupted readings without creating a second active job for the same key. */
export async function recoverMetricJobs(database: MongoDatabaseService, maximum: number, at: string): Promise<number> {
  const registrations = await database.collection('registered_profiles').find({ enabled: true },
    { projection: { username: 1 } }).toArray();
  const monitors = await database.collection('monitors').find({ enabled: true, kind: 'profile' },
    { projection: { username: 1 } }).toArray();
  const targets = [...new Set([...registrations, ...monitors].map(row => String(row.username)))];
  const jobs = database.collection<Document & { _id: string }>('jobs');
  const candidates = await jobs.find({ kind: 'metrics', target: { $in: targets }, $or: [
    { state: 'running', lease_until: { $lt: at } },
    { state: 'failed', last_error: { $in: ['collection_failed', 'worker_interrupted'] } },
    { state: 'queued', attempts: { $gte: maximum }, available_at: { $lte: at } },
  ] }).sort({ updated_at: -1 }).limit(50).toArray();
  let recovered = 0;
  for (const job of candidates) {
    if (job.state === 'failed' && await jobs.findOne({ _id: { $ne: job._id },
      dedupe_key: job.dedupe_key, state: { $in: ['queued', 'running'] } }, { projection: { _id: 1 } })) continue;
    try {
      const result = await jobs.updateOne({ _id: job._id, state: job.state, updated_at: job.updated_at },
        { $set: { state: 'queued', attempts: 0, priority: 1, owner: null,
          lease_until: null, available_at: at, updated_at: at } });
      recovered += result.modifiedCount;
    } catch (error) {
      // A concurrent event may have enqueued the same reading after the check.
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 11000)) throw error;
    }
  }
  return recovered;
}
