import type { Db, Document } from 'mongodb';
import { withProfileLifecycleLock } from './profile-lifecycle-lock';

export const migrateProfileSubscriptions = async (db: Db) => {
  const registrations = db.collection<Document & { _id: string }>('registered_profiles');
  const subscriptions = db.collection<Document & { _id: string }>('profile_subscriptions');
  const legacy = registrations.find({ subscription_managed: { $ne: true }, owner_id: { $type: 'string' } });
  for await (const registration of legacy) {
    const username = String(registration.username || '').trim().toLowerCase();
    if (!/^[a-z0-9._]{1,30}$/.test(username) || registration._id !== `instagram:${username}`)
      throw new Error(`Non-canonical legacy registration requires explicit migration: ${registration._id}`);
    await withProfileLifecycleLock(db, username, async () => {
      const current = await registrations.findOne({ _id: registration._id }, { maxTimeMS: 5000 });
      if (!current || current.subscription_managed) return;
      const workspaceId = current.workspace_id || current.owner_id;
      const at = current.created_at || new Date().toISOString();
      await subscriptions.updateOne({ _id: `${workspaceId}:instagram:${username}` }, { $setOnInsert: {
        workspace_id: workspaceId, owner_id: current.owner_id, created_by: current.created_by || current.owner_id,
        username, source: 'instagram', enabled: current.enabled === true,
        created_at: at, updated_at: current.updated_at || at,
        ...(current.instagram_username ? { instagram_username: current.instagram_username } : {}),
      } }, { upsert: true, maxTimeMS: 5000 });
      // This marker prevents deleted access links from being resurrected on restart.
      await registrations.updateOne({ _id: current._id }, { $set: { subscription_managed: true } }, { maxTimeMS: 5000 });
    });
  }
};
