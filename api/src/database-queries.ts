import type { Collection, Document } from 'mongodb';
import type { Media, Profile } from './instagram.types';
import { countryCatalog } from './geography';
type Row = Document & { _id: string };

/** Shared queries; both processes return the same persisted representation. */
export abstract class DatabaseQueries {
  abstract collection<T extends Document = Document>(name: string): Collection<T>;
  async mediaSnapshot(shortcode: string) {
    const post = await this.collection<Row>('posts').findOne({ _id: shortcode });
    if (!post) return null;
    const media = (post.publishedSnapshot?.media ?? post.media) as Media | undefined;
    const [comments, likes] = await Promise.all([
      this.collection<Row>('comments').find({ shortcode, isPlaceholder: false }).sort({ createdAt: 1, _id: 1 }).toArray(),
      this.collection<Row>('likes').find({ shortcode }).sort({ 'account.username': 1 }).toArray(),
    ]);
    const account = (a: any) => a ? { id: a.instagramId ? `ig:${a.instagramId}` : `username:${a.username}`,
      instagram_id: a.instagramId ?? null, username: a.username, url: a.url,
      full_name: a.fullName ?? null, profile_picture_url: a.profilePictureUrl ?? null,
      is_verified: a.isVerified ?? null, is_private: a.isPrivate ?? null } : null;
    const mapComment = (c: Row) => ({ id: c._id, shortcode: c.shortcode, username: c.username,
      text: c.text, created_at: c.createdAt ?? null, like_count: c.likeCount ?? null,
      fetched_at: c.fetchedAt, author_id: c.authorId ?? null, parent_id: c.parentId ?? null,
      post_url: c.postUrl ?? null, profile_url: c.profileUrl ?? null, url: c.url ?? null,
      reply_count: c.replyCount ?? null, is_placeholder: false, author: account(c.author),
      is_deleted: c.isDeleted === true, deleted_at: c.deletedAt ?? null });
    const metricsHistory = (post.metricsHistory ?? []).map((entry: any) => ({
      shortcode, captured_at: entry.fetchedAt, like_count: entry.metrics?.likeCount ?? null,
      comment_count: entry.metrics?.commentCount ?? null, share_count: entry.metrics?.shareCount ?? null,
      repost_count: entry.metrics?.repostCount ?? null, view_count: entry.metrics?.viewCount ?? null,
      play_count: entry.metrics?.playCount ?? null, save_count: entry.metrics?.saveCount ?? null,
    })).reverse();
    return {
      collectionComplete: post.coverage?.comments?.status === 'complete' && post.coverage?.replies?.status === 'complete',
      shortcode, type: post.type, url: post.url, first_seen: post.firstSeen, last_seen: post.lastSeen,
      is_deleted: post.isDeleted === true, deleted_at: post.deletedAt ?? null,
      geographic_status: post.geographicStatus, country_code: post.countryCode, geographic_reason: post.geographicReason,
      media_id: media?.mediaId ?? null, caption: media?.caption ?? null, title: media?.title ?? null,
      description: media?.description ?? null, image_url: media?.imageUrl ?? null,
      preview: post.preview ?? null,
      video_url: media?.videoUrl ?? null, published_at: media?.publishedAt ?? null,
      metrics: media?.metrics ?? null, comments_disabled: media?.commentsDisabled ?? null,
      like_count_hidden: media?.likeCountHidden ?? null,
      is_paid_partnership: media?.isPaidPartnership ?? null,
      accessibility_caption: media?.accessibilityCaption ?? null,
      author: account(media?.owner), location: media?.location ?? null,
      comments: comments.map(mapComment),
      likes: likes.map(l => ({ ...account(l.account), first_seen: l.firstSeen, last_seen: l.lastSeen })),
      metricsHistory, assets: media?.assets ?? [],
      sources: (post.sources ?? []).map((s: any) => ({ shortcode, source: s.key,
        first_seen: s.firstSeen, last_seen: s.lastSeen })),
      coverage: Object.entries(post.coverage ?? {}).map(([kind, value]) => ({ shortcode, kind, ...(value as object) })),
      terms: post.termMatches ?? [], hashtags: media?.hashtags ?? [], mentions: media?.mentions ?? [],
    };
  }

  async profiles(): Promise<Record<string, Profile>> {
    const docs = await this.collection<Row>('profiles').find().sort({ username: 1 }).toArray();
    return Object.fromEntries(docs.map(d => [d.username, {
      username: d.username, url: d.url, title: d.title, description: d.description,
      imageUrl: d.imageUrl, links: d.links, fetchedAt: d.fetchedAt,
    }]));
  }

  async geographyPolicy() {
    const settings = await this.collection<Row>('settings').findOne({ _id: 'geography' });
    return { settings: settings ? { enabled: settings.enabled, collect_unconfirmed: settings.collectUnconfirmed,
      applies_from: settings.appliesFrom } : null,
      allowedCountries: countryCatalog.filter(c => (settings?.allowedCountries ?? ['BR', 'US']).includes(c.code)) };
  }

}
