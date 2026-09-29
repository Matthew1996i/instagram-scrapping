import { Body, Controller, Delete, Get, Headers, HttpCode, NotFoundException, Param, Post, Query, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { CollectionService } from './collection.service';
import { InstagramService } from './instagram.service';
import { DatabaseService } from './database.service';
import { QueueService } from './queue.service';
import { MonitoringService } from './monitoring.service';
import { validateShortcode } from './config';

@Controller()
export class AppController {
  constructor(private readonly instagram: InstagramService, private readonly collection: CollectionService, private readonly database: DatabaseService, private readonly queue: QueueService, private readonly monitoring: MonitoringService) {}

  private authorize(key: string | undefined): void {
    if (!key || key !== process.env.API_KEY) throw new UnauthorizedException('Invalid API key');
  }

  @Get('health')
  async health(): Promise<{ status: string; database: string }> {
    if (!(await this.database.health())) throw new ServiceUnavailableException('Database unavailable');
    return { status: 'ok', database: 'ok' };
  }

  @Get('session')
  session(@Headers('x-api-key') key?: string) {
    this.authorize(key);
    return this.instagram.sessionStatus();
  }

  @Post('session/reload')
  reloadSession(@Headers('x-api-key') key?: string) {
    this.authorize(key);
    return this.instagram.reloadSession();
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
  @Post('monitors/accounts')
  saveAccount(@Body() body:unknown,@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.saveAccount(body);}
  @Delete('monitors/accounts/:id')
  disableAccount(@Param('id') id:string,@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.disableAccount(id);}
  @Get('monitors/accounts/:id/posts')
  accountPosts(@Param('id') id:string,@Query('limit') limit:string|undefined,@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.accountPosts(id,limit);}
  @Get('monitors/accounts/:id/comments')
  accountComments(@Param('id') id:string,@Query('limit') limit:string|undefined,@Query('offset') offset:string|undefined,@Headers('x-api-key') key?:string) {this.authorize(key);return this.monitoring.monitorComments('profile',id,limit,offset);}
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
    this.authorize(key);return {settings:(await this.database.query('SELECT * FROM geographic_settings')).rows[0],
      allowedCountries:(await this.database.query('SELECT code,name FROM countries WHERE allow_collection ORDER BY code')).rows};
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
