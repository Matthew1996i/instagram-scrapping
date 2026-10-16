import type { Registration } from '@/services/profiles/profiles.types';
export type MonitoringProfileUpdate = { username: string; name: string; followers: number | null; posts: number | null; fetchedAt: string };
export function applyMonitoringProfileUpdate(rows: Registration[] | undefined, update: MonitoringProfileUpdate) {
  return rows?.map(row => row.username !== update.username ? row : { ...row, snapshot: {
    ...row.snapshot, username: row.username, fullName: update.name, fetchedAt: update.fetchedAt,
    counts: { ...row.snapshot?.counts, followers: update.followers ?? row.snapshot?.counts?.followers ?? null,
      posts: update.posts ?? row.snapshot?.counts?.posts ?? null },
  } });
}
