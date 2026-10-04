import type { Registration } from './profiles.types';

export const hasInitialProfile = (profile: Registration): boolean => {
  const snapshot = profile.snapshot;
  return Boolean(snapshot?.fetchedAt
    && [snapshot.counts?.followers, snapshot.counts?.following, snapshot.counts?.posts]
      .every(count => typeof count === 'number' && Number.isFinite(count) && count >= 0));
};
