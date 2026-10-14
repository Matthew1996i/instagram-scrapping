import { ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Db, Document } from 'mongodb';
import type { ProfileLifecycleLease } from './profile-lifecycle-lock';
import type { ProfileEventsService } from './profile-events.service';
import { tombstoneDeletedWorkspaceLinks } from './deleted-workspace-fence';
type Row = Document & { _id: string };
const stale = () => new ServiceUnavailableException('Profile changed concurrently. Please retry.');

export const beginProfileRevision = async (db: Db, username: string, lease: ProfileLifecycleLease) => {
  const at = new Date().toISOString();
  const row = await db.collection<Row>('registered_profiles').findOneAndUpdate({ _id: `instagram:${username}` }, {
    $inc: { subscription_revision: 1 }, $setOnInsert: { username, source: 'instagram', enabled: false,
      subscription_managed: true, created_at: at, next_run_at: at },
  }, { upsert: true, returnDocument: 'after', maxTimeMS: 5000 });
  await lease.assertOwned();
  return Number(row!.subscription_revision);
};

export const reconcileProfileState = async (db: Db, events: ProfileEventsService, username: string, revision: number, lease: ProfileLifecycleLease) => {
  const registrations = db.collection<Row>('registered_profiles');
  const filter = { _id: `instagram:${username}`, subscription_revision: revision };
  await tombstoneDeletedWorkspaceLinks(db, username, revision, lease);
  const demand = !!await db.collection('profile_subscriptions').findOne({ username, source: 'instagram', enabled: true }, { projection: { _id: 1 }, maxTimeMS: 5000 });
  const current = await registrations.findOne(filter, { maxTimeMS: 5000 });
  if (!current) throw stale();
  const at = new Date().toISOString(), messageId = randomUUID(), transitioned = !!current.enabled !== demand;
  await lease.assertOwned();
  const change = transitioned ? demand ? {
    $set: { enabled: true, subscription_managed: true, updated_at: at, initial_message_id: messageId,
      initial_message_at: at, initial_mapping_state: current.initial_mapping_state === 'complete' ? 'complete' : 'pending' },
    $unset: { initial_message_consumed_at: '', initial_mapping_retry_at: '', removal_message_id: '',
      removal_message_at: '', delete_requested: '', scheduling_owner: '', scheduling_lease_until: '' },
  } : { $set: { enabled: false, subscription_managed: true, updated_at: at,
    removal_message_id: messageId, removal_message_at: at } }
    : { $set: { subscription_managed: true } };
  if (!(await registrations.updateOne(filter, change, { maxTimeMS: 5000 })).matchedCount) throw stale();
  await lease.assertOwned();
  // Monotonic fencing also protects this second collection against a paused former lease holder.
  try {
    await db.collection<Row>('monitors').updateOne({ _id: `profile:${username}`, $or: [
      { subscription_revision: { $lte: revision } }, { subscription_revision: { $exists: false } },
    ] }, { $set: { enabled: demand, subscription_revision: revision, updated_at: at },
      $setOnInsert: { id: randomUUID(), kind: 'profile', username, observeFollowers: false,
        interval_seconds: 3600, item_limit: 50, next_run_at: at, created_at: at,
        url: `https://www.instagram.com/${username}/` },
    }, { upsert: true, maxTimeMS: 5000 });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) throw stale();
    throw error;
  }
  // Jobs are retained. Workers recheck the canonical enabled flag before executing;
  // a stale removal must never cancel jobs belonging to a newly reactivated generation.
  if (transitioned) await events.persist({ messageId, username, type: demand ? 'profile_added' : 'profile_removed', createdAt: at });
};
