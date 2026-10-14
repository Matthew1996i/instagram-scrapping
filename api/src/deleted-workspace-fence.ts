import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { Db, Document } from 'mongodb';
import type { ProfileLifecycleLease } from './profile-lifecycle-lock';

export type WorkspaceDeletionFence = { _id: string; deletedAt: string; lastSweptAt: string };
type Link = Document & { _id: string; workspace_id: string };
const options = { maxTimeMS: 5000, timeoutMS: 5000 };
export const workspaceDeletionFences = (db: Db) => db.collection<WorkspaceDeletionFence>('deleted_workspace_subscriptions');

/** Permanent marker: advancing the IAM feed cursor must never discard this fence. */
export const markWorkspaceDeleted = (db: Db, workspaceId: string, deletedAt: string) =>
  workspaceDeletionFences(db).updateOne({ _id: workspaceId }, { $setOnInsert: {
    deletedAt, lastSweptAt: new Date(0).toISOString(),
  } }, { ...options, upsert: true });

export const assertWorkspaceAvailable = async (db: Db, workspaceId: string) => {
  if (await workspaceDeletionFences(db).findOne({ _id: workspaceId }, { ...options, projection: { _id: 1 } }))
    throw new NotFoundException('Workspace unavailable.');
};

/** Also runs during durable profile repair, covering a process dying just after a late link write. */
export const tombstoneDeletedWorkspaceLinks = async (db: Db, username: string, revision: number, lease: ProfileLifecycleLease) => {
  const links = db.collection<Link>('profile_subscriptions');
  for await (const link of links.find({ username, source: 'instagram', deleted_at: { $exists: false } }, options)) {
    const fence = await workspaceDeletionFences(db).findOne({ _id: link.workspace_id }, options);
    if (!fence) continue;
    await lease.assertOwned();
    const result = await links.updateOne({ _id: link._id, deleted_at: { $exists: false }, $or: [
      { lifecycle_revision: { $lte: revision } }, { lifecycle_revision: { $exists: false } },
    ] }, { $set: { enabled: false, deleted_at: fence.deletedAt,
      updated_at: new Date().toISOString(), lifecycle_revision: revision } }, options);
    if (!result.matchedCount && await links.findOne({ _id: link._id, deleted_at: { $exists: false } }, options))
      throw new ServiceUnavailableException('Profile changed concurrently. Please retry.');
  }
};
