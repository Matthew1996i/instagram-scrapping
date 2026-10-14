import type { Metric, ProfileDashboard, ProfileDetail } from './profiles.types';

const observed = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

export function audienceKpis(history: Metric[], from: number, to: number) {
  const selected = history.filter(row => {
    const time = Date.parse(row.capturedAt);
    return Number.isFinite(time) && time >= from && time <= to;
  }).sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt));
  const followers = selected.filter(row => observed(row.followers));
  const first = followers[0], last = followers.at(-1);
  const comparable = first && last && first.capturedAt !== last.capturedAt;
  const growth = comparable ? last.followers! - first.followers! : null;
  return { followers: last?.followers ?? null, growth,
    growthPercent: growth !== null && first.followers! > 0 ? growth / first.followers! * 100 : null,
    following: selected.filter(row => observed(row.following)).at(-1)?.following ?? null,
    publications: selected.filter(row => observed(row.posts)).at(-1)?.posts ?? null,
    from: first?.capturedAt ?? null, to: last?.capturedAt ?? null, observations: followers.length };
}

export function currentFollowers(detail: Pick<ProfileDetail, 'history' | 'snapshot'>) {
  const metric = detail.history.filter(row => observed(row.followers) && Number.isFinite(Date.parse(row.capturedAt)))
    .sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt))[0];
  const snapshot = detail.snapshot;
  if (observed(snapshot?.counts?.followers) && (!metric ||
    Date.parse(snapshot?.fetchedAt || '') > Date.parse(metric.capturedAt))) return snapshot.counts.followers;
  return metric?.followers ?? (observed(snapshot?.counts?.followers) ? snapshot.counts.followers : null);
}

export function publicationKpis(data: ProfileDashboard, followers: number | null) {
  const totals = data.totals;
  const metric = (field: 'likeCount' | 'commentCount' | 'shareCount' | 'viewCount') =>
    totals && totals[`${field}Known`] > 0 ? totals[field] : null;
  const engagement = totals && totals.paired > 0 && followers !== null && followers > 0
    ? totals.interactions / totals.paired / followers * 100 : null;
  return { likes: metric('likeCount'), comments: metric('commentCount'), shares: metric('shareCount'),
    views: metric('viewCount'), engagement, publications: totals?.publications ?? 0,
    complete: totals?.complete ?? 0, sample: totals?.paired ?? 0 };
}
