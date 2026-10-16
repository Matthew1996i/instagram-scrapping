import { visibleProfileUsernames } from './workspace-access';
import { publicationPerformance } from './publication-performance';
import { audienceRange } from './profile-audience';
import { BadRequestException, Controller, Get, Post, Header, Headers, NotFoundException, Param, Query, Req, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { IdentityRequest } from './identity.guard';
import { analyzePeriod, periodStatus, cacheId } from './jev-period-analysis';
import { periodDataCache } from './period-data-cache';
import { profilePeriod } from './profile-period';
import { audienceCell, cellComments } from './audience-cell';
import { RegistrationDatabaseService } from './registration-database.service';
import { ReadDatabaseService } from './read-database.service';
import { MonitoringReadService } from './monitoring-read.service';
import { validateShortcode, validateUsername } from './config';
import { postPageOptions } from './profile-post-page';
import { officialProfile } from './official-profile';

@Controller()
export class AppController {
  constructor(private readonly database: ReadDatabaseService, private readonly monitoring: MonitoringReadService,
    private readonly analysisStore: RegistrationDatabaseService) {}
  private authorize(key: string | undefined): void {
    if (!key || key !== process.env.API_KEY) throw new UnauthorizedException('Invalid API key');
  }
  private async storedJob(id: string) {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) throw new BadRequestException('Invalid job ID');
    let job = await this.database.collection('jobs').findOne({ _id: id } as any);
    if (!job) {
      const event = await this.database.collection('scraping_events').findOne({ _id: id,
        type: 'analysis.requested' } as any);
      if (event?.jobId) job = await this.database.collection('jobs').findOne({ _id: event.jobId } as any);
      else if (event) return { id, state: event.consumedAt ? 'completed' : 'queued' };
    }
    if (!job) throw new NotFoundException('Job not found');
    return job;
  }
  @Get('profiles/:username')
  async profile(@Param('username') username: string, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    const profile = await this.database.models.profiles.findOne({ _id: validateUsername(username) }).lean();
    if (!profile) throw new NotFoundException('Profile not captured');
    return profile;
  }
  @Get('posts/:shortcode')
  post(@Param('shortcode') shortcode: string, @Headers('x-api-key') key?: string) { return this.storedPost(shortcode, key); }
  @Get('reels/:shortcode')
  reel(@Param('shortcode') shortcode: string, @Headers('x-api-key') key?: string) { return this.storedPost(shortcode, key); }
  @Get('posts/:shortcode/comments')
  async comments(@Param('shortcode') shortcode: string, @Headers('x-api-key') key?: string) { return (await this.storedPost(shortcode, key)).comments; }
  @Get('posts/:shortcode/likes')
  async likes(@Param('shortcode') shortcode: string, @Headers('x-api-key') key?: string) { return (await this.storedPost(shortcode, key)).likes; }
  @Get('feed')
  feed(@Query('limit') rawLimit: string | undefined, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    const limit = rawLimit === undefined ? 50 : Number(rawLimit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new BadRequestException('Invalid limit');
    return this.database.collection('posts').find({ sourceKeys: 'feed', geographicStatus: { $ne: 'excluded' } }).sort({ lastSeen: -1 }).limit(limit).toArray();
  }
  @Get('posts/:shortcode/image')
  async imageUrl(@Param('shortcode') raw: string, @Query('position') rawPosition: string | undefined,
    @Headers('x-api-key') key?: string) {
    this.authorize(key);
    const shortcode = validateShortcode(raw), position = Number(rawPosition ?? 0);
    if (!Number.isSafeInteger(position) || position < 0 || position > 19) throw new BadRequestException('Invalid position');
    const post = await this.database.collection('posts').findOne({ _id: shortcode } as any,
      { projection: { 'media.imageUrl': 1, 'media.assets': 1, 'publishedSnapshot.media': 1, 'preview.imageUrl': 1 } });
    const media = post?.publishedSnapshot?.media ?? post?.media;
    const source = media?.assets?.find((a: any) => a.position === position)?.imageUrl ??
      (position === 0 ? media?.imageUrl ?? post?.preview?.imageUrl : null);
    if (!source) throw new NotFoundException('Image URL not captured');
    return { url: source };
  }

  @Get('health')
  async health(): Promise<{ status: string; database: string }> {
    if (!(await this.database.health())) throw new ServiceUnavailableException('Database unavailable');
    return { status: 'ok', database: 'ok' };
  }

  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  async metrics(): Promise<string> {
    const [posts, comments, receipts, snapshots, observing, latestCapture, queued, running, completed, failed] = await Promise.all([
      this.database.collection('posts').estimatedDocumentCount(),
      this.database.collection('comments').estimatedDocumentCount(),
      this.database.collection('capture_receipts').estimatedDocumentCount(),
      this.database.collection('social_snapshot_history').estimatedDocumentCount(),
      this.database.collection('monitors').countDocuments({ kind: 'profile', enabled: true, observeFollowers: true }),
      this.database.collection('capture_receipts').find().sort({ lastCapturedAt: -1 })
        .limit(1).next(),
      ...(['queued', 'running', 'completed', 'failed'] as const)
        .map(state => this.database.collection('jobs').countDocuments({ state })),
    ]);
    const count = new Map([['queued', queued], ['running', running],
      ['completed', completed], ['failed', failed]]);
    const lines = [
      '# HELP instagram_jobs Number of persisted jobs by state.',
      '# TYPE instagram_jobs gauge',
      ...(['queued', 'running', 'completed', 'failed'] as const)
        .map(state => `instagram_jobs{state="${state}"} ${count.get(state) ?? 0}`),
      '# HELP instagram_posts Stored post documents.', '# TYPE instagram_posts gauge', `instagram_posts ${posts}`,
      '# HELP instagram_comments Stored comment documents.', '# TYPE instagram_comments gauge', `instagram_comments ${comments}`,
      '# HELP instagram_capture_receipts Distinct committed captures.',
      '# TYPE instagram_capture_receipts gauge', `instagram_capture_receipts ${receipts}`,
      '# HELP instagram_social_snapshots Historical relationship snapshots.',
      '# TYPE instagram_social_snapshots gauge', `instagram_social_snapshots ${snapshots}`,
      '# HELP instagram_observed_profiles Profiles opted into follower observation.',
      '# TYPE instagram_observed_profiles gauge', `instagram_observed_profiles ${observing}`,
      '# HELP instagram_last_capture_timestamp_seconds Time of latest committed capture.',
      '# TYPE instagram_last_capture_timestamp_seconds gauge',
      `instagram_last_capture_timestamp_seconds ${latestCapture?.lastCapturedAt ? Date.parse(String(latestCapture.lastCapturedAt)) / 1000 : 0}`,
    ];
    return `${lines.join('\n')}\n`;
  }

  @Get('stored/posts/:shortcode')
  async storedPost(@Param('shortcode') shortcode:string,@Headers('x-api-key') key?:string) {
    this.authorize(key);const post=await this.database.mediaSnapshot(validateShortcode(shortcode));
    if(!post)throw new NotFoundException('Post not captured');return post;
  }

  @Get('monitors/accounts')
  monitoredAccounts(@Req() request: IdentityRequest, @Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.accounts(request.identity.workspace);}

  @Get('registered-profiles')
  async registeredProfiles(@Req() request: IdentityRequest, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    const profiles = await this.monitoring.registeredProfiles(request.identity.workspace);
    return profiles;
  }

  @Get('registered-profiles/:username')
  registeredProfile(@Req() request: IdentityRequest, @Param('username') username: string, @Headers('x-api-key') key?: string,
    @Query('view') view?: string, @Query('page') page?: string, @Query('limit') limit?: string,
    @Query('type') type?: string) {
    this.authorize(key); return this.refreshRegisteredProfile(request, username, view, page, limit, type);
  }
  private async refreshRegisteredProfile(request: IdentityRequest, username: string, view?: string, page?: string, limit?: string, type?: string) {
    const options = postPageOptions(page, limit, type);
    if (process.env.OFFICIAL_SERVICE_KEY) await officialProfile(request, validateUsername(username), true).catch(() => undefined);
    return this.monitoring.registeredProfile(username, view === 'summary' || view === 'metadata', options, view !== 'metadata', request.identity.workspace);
  }
  @Get('registered-profiles/:username/audience')
  async registeredProfileAudience(@Param('username') username: string, @Headers('x-api-key') key?: string,
    @Query('from') from?: string, @Query('to') to?: string) {
    this.authorize(key);
    const range = audienceRange(from, to), name = validateUsername(username);
    return profilePeriod(this.database, this.analysisStore, this.monitoring, name, range);
  }
  @Post('registered-profiles/:username/audience/analysis')
  async analyzeAudience(@Param('username') raw: string, @Headers('x-api-key') key?: string,
    @Query('from') from?: string, @Query('to') to?: string, @Query('day') day?: string, @Query('hour') hour?: string) {
    this.authorize(key);
    const username = validateUsername(raw), range = audienceRange(from, to);
    if (!await this.database.models.registrations.exists({ _id: `instagram:${username}` })) throw new NotFoundException('Registered profile not found');
    return analyzePeriod(this.database, username, range, audienceCell(day, hour), this.analysisStore.database.collection('audience_period_analysis'), this.analysisStore.database.collection('settings'));
  }
  @Get('registered-profiles/:username/audience/analysis')
  async audienceAnalysis(@Param('username') raw: string, @Headers('x-api-key') key?: string,
    @Query('from') from?: string, @Query('to') to?: string, @Query('day') day?: string, @Query('hour') hour?: string) {
    this.authorize(key);
    const username = validateUsername(raw), range = audienceRange(from, to);
    if (!await this.database.models.registrations.exists({ _id: `instagram:${username}` })) throw new NotFoundException('Registered profile not found');
    return periodStatus(username, range, audienceCell(day, hour));
  }
  @Get('registered-profiles/:username/audience/comments')
  async audienceComments(@Param('username') raw: string, @Headers('x-api-key') key?: string,
    @Query('from') from?: string, @Query('to') to?: string, @Query('day') day?: string, @Query('hour') hour?: string, @Query('page') rawPage?: string) {
    this.authorize(key);
    const username = validateUsername(raw), range = audienceRange(from, to), cell = audienceCell(day, hour), page = Number(rawPage ?? 1);
    if (!cell || !Number.isSafeInteger(page) || page < 1 || page > 10000) throw new BadRequestException('Invalid comment page or cell');
    return periodDataCache(this.analysisStore.database.collection('audience_period_dashboard'), `comments:${cacheId(username, range, cell)}:page:${page}`, async () => {
    if (!await this.database.models.registrations.exists({ _id: `instagram:${username}` })) throw new NotFoundException('Registered profile not found');
    const [comments, analysis] = await Promise.all([
      cellComments(this.database, username, range, cell, page),
      analyzePeriod(this.database, username, range, cell, this.analysisStore.database.collection('audience_period_analysis'), this.analysisStore.database.collection('settings')),
    ]);
    return { ...comments, analysis };
    });
  }
  @Get('registered-profiles/:username/dashboard')
  registeredProfileDashboard(@Param('username') username: string, @Headers('x-api-key') key?: string) {
    this.authorize(key); return this.monitoring.registeredProfileDashboard(username);
  }
  @Get('registered-profiles/:username/publications/performance')
  async publicationPerformance(@Param('username') raw: string, @Headers('x-api-key') key?: string,
    @Query('from') from?: string, @Query('to') to?: string, @Query('allTime') allTime?: string) {
    this.authorize(key);
    const username = validateUsername(raw), range = allTime === 'true' ? { from: new Date(0), to: new Date() } : audienceRange(from, to);
    if (!await this.database.models.registrations.exists({ _id: `instagram:${username}` })) throw new NotFoundException('Registered profile not found');
    return publicationPerformance(this.database, username, range, allTime === 'true');
  }
  @Get('registered-profiles/:username/publications')
  registeredProfilePosts(@Param('username') username: string, @Headers('x-api-key') key?: string,
    @Query('page') page?: string, @Query('limit') limit?: string, @Query('type') type?: string) {
    this.authorize(key); return this.monitoring.registeredProfilePosts(username, postPageOptions(page, limit, type));
  }

  @Get('registered-profiles/:username/analysis')
  registeredProfileAnalysis(@Param('username') username: string, @Headers('x-api-key') key?: string) {
    this.authorize(key); return this.database.models.analyses.findOne({ _id: `instagram:${validateUsername(username)}` }, { status: 1, model: 1, answers: 1, analyzedAt: 1 }).lean();
  }

  @Get('monitors/accounts/:id/posts')
  accountPosts(@Param('id') id:string,@Query('limit') limit:string|undefined,@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.accountPosts(id,limit);}

  @Get('monitors/accounts/:id/comments')
  accountComments(@Param('id') id:string,@Query('limit') limit:string|undefined,@Query('offset') offset:string|undefined,@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.monitorComments('profile',id,limit,offset);}

  @Get('monitors/accounts/:id/relationships')
  relationships(@Param('id') id:string,@Query('direction') direction:string,@Query('limit') limit:string|undefined,@Query('offset') offset:string|undefined,@Headers('x-api-key') key?:string) {
    this.authorize(key);return this.monitoring.relationships(id,direction,limit,offset);
  }

  @Get('monitors/accounts/:id/relationship-snapshots')
  relationshipSnapshots(@Param('id') id:string,@Query('direction') direction:string,@Query('limit') limit:string|undefined,@Headers('x-api-key') key?:string) {
    this.authorize(key);return this.monitoring.relationshipSnapshots(id,direction,limit);
  }

  @Get('monitors/accounts/:id/relationship-snapshots/compare')
  compareRelationshipSnapshots(@Param('id') id:string,@Query('direction') direction:string,@Query('from') from:string,@Query('to') to:string,@Headers('x-api-key') key?:string) {
    this.authorize(key);return this.monitoring.compareRelationshipSnapshots(id,direction,from,to);
  }

  @Get('monitors/accounts/:id/common/:otherId')
  commonRelationships(@Param('id') id:string,@Param('otherId') otherId:string,@Query('direction') direction:string,@Query('limit') limit:string|undefined,@Headers('x-api-key') key?:string) {
    this.authorize(key);return this.monitoring.commonRelationships(id,otherId,direction,limit);
  }

  @Get('monitors/terms')
  monitoredTerms(@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.terms();}

  @Get('monitors/terms/:id/posts')
  termPosts(@Param('id') id:string,@Query('limit') limit:string|undefined,@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.termPosts(id,limit);}

  @Get('monitors/terms/:id/comments')
  termComments(@Param('id') id:string,@Query('limit') limit:string|undefined,@Query('offset') offset:string|undefined,@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.monitorComments('term',id,limit,offset);}

  @Get('monitors/hashtags')
  hashtags(@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.hashtags();}

  @Get('monitors/hashtags/:id/comments')
  hashtagComments(@Param('id') id:string,@Query('limit') limit:string|undefined,@Query('offset') offset:string|undefined,@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.monitorComments('term',id,limit,offset);}

  @Get('monitors/hashtags/:id/posts')
  hashtagPosts(@Param('id') id:string,@Query('limit') limit:string|undefined,@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.termPosts(id,limit);}

  @Get('monitors/geography')
  async geographyPolicy(@Headers('x-api-key') key?:string) {
    this.authorize(key);return this.database.geographyPolicy();
  }

  @Get('monitors/feed')
  monitoredFeed(@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.feed();}

  @Get('jobs')
  async jobs(@Req() request: IdentityRequest, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    const usernames = await visibleProfileUsernames(this.database, request.identity.workspace);
    return this.database.collection('jobs').find({ $or: [{ account: { $in: usernames } },
      { kind: { $in: ['profile', 'profile_posts', 'metrics', 'analysis', 'social'] }, target: { $in: usernames } }] }).sort({ created_at: -1 }).limit(100).toArray();
  }

  @Get('jobs/:id')
  job(@Param('id') id: string, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    return this.storedJob(id);
  }

  @Get('collections')
  async snapshots(@Req() request: IdentityRequest, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    const usernames = await visibleProfileUsernames(this.database, request.identity.workspace);
    return this.database.collection('profiles').find({ _id: { $in: usernames } } as never).toArray();
  }
}
