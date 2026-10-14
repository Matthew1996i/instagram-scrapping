import { mappingCheckpointSchema, mappingDivergenceSchema } from './mapping-schema';
import { Schema, type Connection } from 'mongoose';

export type RegisteredProfileRecord = {
  subscription_managed?: boolean;
  owner_id?: string;
  workspace_id?: string;
  created_by?: string;
  _id: string; username: string; instagram_username?: string; source: 'instagram'; enabled: boolean;
  next_run_at: string; updated_at: string; created_at?: string;
  initial_mapping_state?: string; initial_mapping_completed_at?: string; initial_mapping_retry_at?: string;
};
export type ProfileSubscriptionRecord = {
  _id: string; workspace_id: string; owner_id: string; created_by: string;
  username: string; instagram_username?: string; source: 'instagram'; enabled: boolean;
  created_at: string; updated_at: string;
};
export type JevSettingsRecord = {
  _id: string; encrypted?: { version: number; iv: string; ciphertext: string; tag: string };
  updatedAt?: string;
};
export type ProfileAnalysisRecord = {
  _id: string; username: string; source: string; status: string;
  analysisVersion?: number; evidenceHash?: string; evidence?: unknown;
  model?: string; answers?: Record<string, unknown>; analyzedAt?: string;
};
export type ProfileSnapshotRecord = {
  _id: string; username: string; title?: string; description?: string; biography?: string;
  imageUrl?: string; fullName?: string | null; category?: string | null;
  isVerified?: boolean | null; isPrivate?: boolean | null;
  counts?: Record<string, number | null>; fetchedAt?: string;
  links?: unknown[];
};
export type ProfileMetricRecord = {
  _id: string; username: string; capturedAt: string;
  followers: number | null; following: number | null; posts: number | null;
};
export type ProfilePostRecord = {
  _id: string; shortcode: string; type: 'post' | 'reel'; url: string;
  firstSeen: string; lastSeen?: string; sourceKeys: string[];
  media?: Record<string, any>; preview?: Record<string, any>; coverage?: Record<string, any>;
  collectionFinalizedAt?: string;
  mappingCheckpoint?: import('./post-mapping').MappingCheckpoint;
  publishedSnapshot?: import('./publication-readiness').PublishedSnapshot;
  isDeleted?: boolean; deletedAt?: string | null;
  metricsHistory?: unknown[];
};

const options = { strict: false, versionKey: false, autoIndex: false } as const;

export function createDomainModels(connection: Connection) {
  const registrations = connection.model<RegisteredProfileRecord>('RegisteredProfile', new Schema({
    _id: String, username: { type: String, required: true }, source: { type: String, enum: ['instagram'] },
    owner_id: String, workspace_id: String, created_by: String, instagram_username: String, enabled: Boolean, next_run_at: String, updated_at: String, created_at: String,
  }, options), 'registered_profiles');
  const subscriptions = connection.model<ProfileSubscriptionRecord>('ProfileSubscription', new Schema({
    _id: String, workspace_id: String, owner_id: String, created_by: String, username: { type: String, required: true },
    instagram_username: String, source: { type: String, enum: ['instagram'] }, enabled: Boolean, created_at: String, updated_at: String,
  }, options), 'profile_subscriptions');
  const settings = connection.model<JevSettingsRecord>('JevSettings', new Schema({
    _id: String, encrypted: Schema.Types.Mixed, updatedAt: String,
  }, options), 'settings');
  const analyses = connection.model<ProfileAnalysisRecord>('ProfileAnalysis', new Schema({
    _id: String, username: String, source: String, status: String, analysisVersion: Number,
    evidenceHash: String, evidence: Schema.Types.Mixed, model: String, answers: Schema.Types.Mixed,
    analyzedAt: String,
  }, options), 'profile_analysis');
  const profiles = connection.model<ProfileSnapshotRecord>('ProfileSnapshot', new Schema({
    _id: String, username: String, title: String, description: String, biography: String,
    imageUrl: String, fullName: String, category: String, isVerified: Boolean, isPrivate: Boolean,
    counts: Schema.Types.Mixed, fetchedAt: String, links: [Schema.Types.Mixed],
  }, options), 'profiles');
  const metrics = connection.model<ProfileMetricRecord>('ProfileMetric', new Schema({
    _id: String, username: String, capturedAt: String, followers: Number, following: Number, posts: Number,
  }, options), 'profile_metric_history');
  const posts = connection.model<ProfilePostRecord>('ProfilePost', new Schema({
    _id: String, shortcode: String, type: String, url: String, firstSeen: String, lastSeen: String,
    sourceKeys: [String], media: Schema.Types.Mixed, preview: Schema.Types.Mixed,
    coverage: Schema.Types.Mixed, metricsHistory: [Schema.Types.Mixed], collectionFinalizedAt: String,
    publishedSnapshot: Schema.Types.Mixed, mappingCheckpoint: mappingCheckpointSchema, isDeleted: Boolean, deletedAt: String,
  }, options), 'posts');
  const mappingDivergences = connection.model('MappingDivergence', mappingDivergenceSchema, 'post_mapping_divergences');
  return { registrations, subscriptions, settings, analyses, profiles, metrics, posts, mappingDivergences };
}

export type DomainModels = ReturnType<typeof createDomainModels>;
