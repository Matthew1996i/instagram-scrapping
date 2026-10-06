import { BadRequestException, Controller, Get, Header, Headers, NotFoundException, Param, Query, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ReadDatabaseService } from './read-database.service';
import { MonitoringReadService } from './monitoring-read.service';
import { validateShortcode, validateUsername } from './config';

@Controller()
export class AppController {
  constructor(private readonly database: ReadDatabaseService, private readonly monitoring: MonitoringReadService) {}
  private authorize(key: string | undefined): void {
    if (!key || key !== process.env.API_KEY) throw new UnauthorizedException('Invalid API key');
  }
  private async storedJob(id: string) {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) throw new BadRequestException('Invalid job ID');
    const job = await this.database.collection('jobs').findOne({ _id: id } as any);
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
  monitoredAccounts(@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.accounts();}

  @Get('registered-profiles')
  registeredProfiles(@Headers('x-api-key') key?: string) { this.authorize(key); return this.monitoring.registeredProfiles(); }

  @Get('registered-profiles/:username')
  registeredProfile(@Param('username') username: string, @Headers('x-api-key') key?: string) {
    this.authorize(key); return this.monitoring.registeredProfile(username);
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
  jobs(@Headers('x-api-key') key?: string) {
    this.authorize(key);
    return this.database.collection('jobs').find().sort({ created_at: -1 }).limit(100).toArray();
  }

  @Get('jobs/:id')
  job(@Param('id') id: string, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    return this.storedJob(id);
  }

  @Get('collections')
  snapshots(@Headers('x-api-key') key?: string) {
    this.authorize(key);
    return this.database.profiles();
  }
}
