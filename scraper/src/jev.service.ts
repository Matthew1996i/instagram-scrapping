import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { MongoDatabaseService } from './database.mongo.service';
import type { Document } from 'mongodb';
import type { Profile } from './instagram.types';
import { decryptJevKey, encryptJevKey } from './jev-credentials';
import { JEV_ANALYSIS_VERSION, JEV_QUESTIONS } from './jev-questions';
import { validateUsername } from './config';

@Injectable()
export class JevService {
  constructor(private readonly database: MongoDatabaseService) {}

  private get credentials() { return this.database.models.settings; }
  async keyStatus() {
    const configured = await this.credentials.findOne({ _id: 'jev_credentials' }).lean();
    return { configured: Boolean(configured?.encrypted || process.env.TYPESAFE_API_KEY),
      source: configured?.encrypted ? 'dashboard' : process.env.TYPESAFE_API_KEY ? 'environment' : null,
      updatedAt: configured?.updatedAt ?? null };
  }
  async saveKey(raw: unknown) {
    const key = raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>).key : undefined;
    if (typeof key !== 'string' || key.trim().length < 12 || key.trim().length > 512 || /\s/.test(key))
      throw new BadRequestException('JEV API key must have 12 to 512 characters without whitespace');
    await this.credentials.updateOne({ _id: 'jev_credentials' }, { $set: {
      encrypted: encryptJevKey(key.trim()), updatedAt: new Date().toISOString(),
    } }, { upsert: true });
    return this.keyStatus();
  }
  async clearKey() {
    await this.credentials.deleteOne({ _id: 'jev_credentials' });
    return this.keyStatus();
  }
  private async key(): Promise<string | undefined> {
    const configured = await this.credentials.findOne({ _id: 'jev_credentials' }).lean();
    return configured?.encrypted ? decryptJevKey(configured.encrypted) : process.env.TYPESAFE_API_KEY;
  }

  async getAnalysis(username: string) {
    const name = validateUsername(username);
    return this.database.models.analyses.findOne({ _id: `instagram:${name}` },
      { status: 1, model: 1, answers: 1, analyzedAt: 1 }).lean();
  }

  async analyze(profile: Profile, force = false) {
    const posts = await this.database.collection('posts').find({ sourceKeys: `profile:${profile.username}`,
      'media.caption': { $type: 'string' } },
    { projection: { shortcode: 1, type: 1, media: 1, preview: 1, firstSeen: 1 } })
      .sort({ firstSeen: -1 }).limit(80).toArray();
    const shortcodes = posts.map(post => String(post.shortcode));
    const comments = shortcodes.length ? await this.database.collection('comments').find({ shortcode: { $in: shortcodes },
      text: { $type: 'string' }, isDeleted: { $ne: true } }, { projection: { shortcode: 1, text: 1 } }).limit(60).toArray() : [];
    const evidence = {
      profile: { username: profile.username, title: profile.title, description: profile.description,
        biography: profile.biography ?? null, category: profile.category ?? null,
        externalUrl: profile.externalUrl ?? null, isVerified: profile.isVerified ?? null,
        counts: profile.counts ?? null, fetchedAt: profile.fetchedAt },
      sample: { availablePosts: posts.length, hasMorePosts: posts.length === 80 },
      posts: posts.map(post => {
        const media = post.media as Record<string, any> | undefined;
        return { shortcode: post.shortcode, type: post.type, publishedAt: media?.publishedAt ?? null,
          title: media?.title ?? null, caption: String(media?.caption ?? '').slice(0, 900),
          hashtags: media?.hashtags ?? [], mentions: media?.mentions ?? [],
          location: media?.location?.name ?? null, isPaidPartnership: media?.isPaidPartnership ?? null,
          metrics: media?.metrics ?? null };
      }),
      comments: comments.map(comment => ({ shortcode: comment.shortcode,
        text: String(comment.text).slice(0, 240) })),
    };
    const state = JSON.stringify(evidence).slice(0, 70000);
    const evidenceHash = createHash('sha256').update(String(JEV_ANALYSIS_VERSION)).update(state).digest('hex');
    const id = `instagram:${profile.username}`;
    const collection = this.database.models.analyses;
    const previous = await collection.findOne({ _id: id }).lean();
    if (!force && previous?.evidenceHash === evidenceHash) return previous;
    const key = await this.key();
    if (!key) return { status: 'not_configured' as const };
    const response = await fetch('https://api.typesafe.ai/v1/systemone', {
      method: 'POST', signal: AbortSignal.timeout(30000),
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: process.env.JEV_MODEL || 'jev-latest', state, questions: JEV_QUESTIONS }),
    });
    if (!response.ok) throw new ServiceUnavailableException(`JEV API returned HTTP ${response.status}`);
    const result: unknown = await response.json();
    if (!result || typeof result !== 'object' || !('answers' in result))
      throw new ServiceUnavailableException('Invalid JEV API response');
    const record = { _id: id, username: profile.username, source: 'instagram', status: 'completed',
      analysisVersion: JEV_ANALYSIS_VERSION, evidenceHash, evidence, model: (result as { model?: unknown }).model,
      answers: (result as { answers: unknown }).answers, analyzedAt: new Date().toISOString() };
    await collection.replaceOne({ _id: id }, record, { upsert: true });
    return record;
  }
}
