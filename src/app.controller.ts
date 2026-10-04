import { Body, Controller, Delete, Get, Header, Headers, HttpCode, NotFoundException, Param, Post, Query, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { CollectionService } from './collection.service';
import { InstagramService } from './instagram.service';
import { DatabaseService } from './database.service';
import { QueueService } from './queue.service';
import { MonitoringService } from './monitoring.service';
import { validateShortcode, validateUsername } from './config';
import { JevService } from './jev.service';

@Controller()
export class AppController {
  constructor(private readonly instagram: InstagramService, private readonly collection: CollectionService, private readonly database: DatabaseService, private readonly queue: QueueService, private readonly monitoring: MonitoringService, private readonly jev: JevService) {}

  private authorize(key: string | undefined): void {
    if (!key || key !== process.env.API_KEY) throw new UnauthorizedException('Invalid API key');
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

  @Get('session')
  session(@Headers('x-api-key') key?: string) {
    this.authorize(key);
    return this.instagram.sessionStatus();
  }

  @Get('settings/jev')
  jevSettings(@Headers('x-api-key') key?: string) { this.authorize(key); return this.jev.keyStatus(); }
  @Post('settings/jev')
  async saveJevSettings(@Body() body: unknown, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    const status = await this.jev.saveKey(body);
    const profiles = await this.monitoring.registeredProfiles();
    for (const profile of profiles) if (profile.enabled) {
      const snapshot = await this.database.collection('profiles').findOne({ username: profile.username });
      if (snapshot) await this.queue.enqueueInitialAnalysis(String(profile.username));
    }
    return status;
  }
  @Delete('settings/jev')
  clearJevSettings(@Headers('x-api-key') key?: string) { this.authorize(key); return this.jev.clearKey(); }

  @Post('session/reload')
  reloadSession(@Headers('x-api-key') key?: string, @Body() body?: { login?: number }) {
    this.authorize(key);
    return this.instagram.reloadSession(body?.login ?? 1);
  }

  @Post('session/login')
  @HttpCode(202)
  beginManualLogin(@Headers('x-api-key') key?: string, @Body() body?: { login?: number }) {
    this.authorize(key);
    return this.instagram.beginManualLogin(body?.login ?? 1);
  }

  @Get('profiles/:username')
  @HttpCode(202)
  profile(@Param('username') username: string, @Query('limit') limit: string | undefined, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    return this.queue.enqueue('profile', username, limit);
  }

  @Get('feed')
  @HttpCode(202)
  feed(@Query('limit') limit: string | undefined, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    return this.queue.enqueue('feed', '', limit);
  }

  @Get('posts/:shortcode')
  @HttpCode(202)
  post(@Param('shortcode') shortcode: string, @Query('limit') limit: string | undefined, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    return this.queue.enqueue('post', shortcode,limit);
  }

  @Get('reels/:shortcode')
  @HttpCode(202)
  reel(@Param('shortcode') shortcode: string, @Query('limit') limit: string | undefined, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    return this.queue.enqueue('reel', shortcode,limit);
  }

  @Get('posts/:shortcode/comments')
  @HttpCode(202)
  comments(@Param('shortcode') shortcode: string, @Query('limit') limit: string | undefined, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    return this.queue.enqueue('comments', shortcode, limit);
  }

  @Get('posts/:shortcode/likes')
  @HttpCode(202)
  likes(@Param('shortcode') shortcode:string,@Query('limit') limit:string|undefined,@Headers('x-api-key') key?:string) {
    this.authorize(key);return this.queue.enqueue('likes',shortcode,limit);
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
  @Post('registered-profiles')
  registerProfile(@Body() body: unknown, @Headers('x-api-key') key?: string) {
    this.authorize(key); return this.monitoring.registerProfile(body);
  }
  @Delete('registered-profiles/:username')
  removeRegisteredProfile(@Param('username') username: string, @Headers('x-api-key') key?: string) {
    this.authorize(key); return this.monitoring.removeRegisteredProfile(username);
  }
  @Get('registered-profiles/:username')
  registeredProfile(@Param('username') username: string, @Headers('x-api-key') key?: string) {
    this.authorize(key); return this.monitoring.registeredProfile(username);
  }
  @Get('registered-profiles/:username/analysis')
  registeredProfileAnalysis(@Param('username') username: string, @Headers('x-api-key') key?: string) {
    this.authorize(key); return this.jev.getAnalysis(username);
  }
  @Post('registered-profiles/:username/analyze')
  async analyzeRegisteredProfile(@Param('username') username: string, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    const name = validateUsername(username);
    const registered = await this.database.collection<{ _id: string }>('registered_profiles')
      .findOne({ _id: `instagram:${name}`, enabled: true }, { projection: { _id: 1 } });
    if (!registered) throw new NotFoundException('Registered profile not found');
    return this.queue.enqueue('analysis', name, undefined, 'manual');
  }
  @Post('monitors/accounts')
  saveAccount(@Body() body:unknown,@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.saveAccount(body);}
  @Delete('monitors/accounts/:id')
  disableAccount(@Param('id') id:string,@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.disableAccount(id);}
  @Get('monitors/accounts/:id/posts')
  accountPosts(@Param('id') id:string,@Query('limit') limit:string|undefined,@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.accountPosts(id,limit);}
  @Get('monitors/accounts/:id/comments')
  accountComments(@Param('id') id:string,@Query('limit') limit:string|undefined,@Query('offset') offset:string|undefined,@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.monitorComments('profile',id,limit,offset);}
  @Post('monitors/accounts/:id/refresh-network')
  refreshNetwork(@Param('id') id:string,@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.refreshRelationships(id);}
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
  @Post('monitors/terms')
  saveTerm(@Body() body:unknown,@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.saveTerm(body);}
  @Delete('monitors/terms/:id')
  disableTerm(@Param('id') id:string,@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.disableTerm(id);}
  @Get('monitors/terms/:id/posts')
  termPosts(@Param('id') id:string,@Query('limit') limit:string|undefined,@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.termPosts(id,limit);}
  @Get('monitors/terms/:id/comments')
  termComments(@Param('id') id:string,@Query('limit') limit:string|undefined,@Query('offset') offset:string|undefined,@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.monitorComments('term',id,limit,offset);}
  @Get('monitors/hashtags')
  hashtags(@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.hashtags();}
  @Post('monitors/hashtags')
  saveHashtag(@Body() body:unknown,@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.saveHashtag(body);}
  @Delete('monitors/hashtags/:id')
  disableHashtag(@Param('id') id:string,@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.disableTerm(id);}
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
  @Post('monitors/feed')
  saveFeedMonitor(@Body() body:unknown,@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.saveFeed(body);}

  @Get('jobs')
  jobs(@Headers('x-api-key') key?: string) {
    this.authorize(key);
    return this.queue.list();
  }

  @Get('jobs/:id')
  job(@Param('id') id: string, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    return this.queue.get(id);
  }

  @Post('jobs/:id/retry')
  @HttpCode(202)
  retry(@Param('id') id: string, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    return this.queue.retry(id);
  }

  @Get('collections')
  snapshots(@Headers('x-api-key') key?: string) {
    this.authorize(key);
    return this.collection.snapshots();
  }
}
