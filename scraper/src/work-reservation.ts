import type { MongoDatabaseService } from './database.mongo.service';

/** One active stage per profile or publication, also across multiple scraper processes. */
export async function reserveWork(database: MongoDatabaseService, resource: string, owner: string, jobId: string) {
  const reservations = database.collection<{ _id: string }>('scraping_reservations');
  const at = new Date().toISOString();
  try {
    const claimed = await reservations.findOneAndUpdate({ _id: resource,
      $or: [{ leaseUntil: { $lte: at } }, { owner, jobId }] }, { $set: {
      owner, jobId, leaseUntil: new Date(Date.now() + 90_000).toISOString(),
    } }, { upsert: true, returnDocument: 'after' });
    return Boolean(claimed);
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return false;
    throw error;
  }
}
export async function renewWork(database: MongoDatabaseService, resource: string, owner: string, jobId: string) {
  await database.collection<{ _id: string }>('scraping_reservations').updateOne({ _id: resource, owner, jobId },
    { $set: { leaseUntil: new Date(Date.now() + 90_000).toISOString() } });
}
export async function releaseWork(database: MongoDatabaseService, resource: string, owner: string, jobId: string) {
  await database.collection<{ _id: string }>('scraping_reservations').deleteOne({ _id: resource, owner, jobId });
}
