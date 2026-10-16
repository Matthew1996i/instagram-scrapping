import { RegistrationDatabaseService } from './registration-database.service';
import { officialComments } from './official-comments';
import { officialCommentSentiment } from './official-comment-sentiment';
import { Controller, Get, Query, Req } from '@nestjs/common';
import type { IdentityRequest } from './identity.guard';
import { validateUsername } from './config';
import { officialInsights, officialDemographics, officialStories } from './official-insights';
import { officialDetails, officialDetailResponse } from './official-profile-details';
import { officialProfile, connectedProfiles } from './official-profile';

@Controller('instagram-official')
export class OfficialLookupController {
  constructor(private readonly store: RegistrationDatabaseService) {}
  @Get('comments') comments(@Req() request: IdentityRequest, @Query('username') raw = '', @Query('from') from = '', @Query('to') to = '') {
    return officialComments(request, validateUsername(raw.trim().replace(/^@/, '').toLowerCase()), from, to);
  }
  @Get('comment-sentiment') async sentiment(@Req() request: IdentityRequest, @Query('username') raw = '', @Query('from') from = '', @Query('to') to = '') {
    const username = validateUsername(raw.trim().replace(/^@/, '').toLowerCase());
    return officialCommentSentiment(this.store.database, request.identity.workspace.id, username, await officialComments(request, username, from, to), from, to);
  }
  @Get('stories') async stories(@Req() request: IdentityRequest, @Query('username') raw = '', @Query('from') from = '', @Query('to') to = '') {
    const username = validateUsername(raw.trim().replace(/^@/, '').toLowerCase());
    const result = await officialStories(request, username, undefined, from, to) as { stories: Array<{ id: string; hasImage: boolean }> };
    return { ...result, stories: result.stories.map(story => ({ ...story, imageUrl: story.hasImage
      ? `/api/assets/instagram-official/story-media?${new URLSearchParams({ username, storyId: story.id })}` : null })) };
  }
  @Get('demographics') async demographics(@Req() request: IdentityRequest, @Query('username') raw = '',
    @Query('audience') audience = 'engaged', @Query('timeframe') timeframe = 'this_week') {
    return officialDemographics(request, validateUsername(raw.trim().replace(/^@/, '').toLowerCase()), audience, timeframe);
  }
  @Get('insights') async insights(@Req() request: IdentityRequest, @Query('username') raw = '',
    @Query('from') from = '', @Query('to') to = '', @Query('section') section = 'all') {
    return officialInsights(request, validateUsername(raw.trim().replace(/^@/, '').toLowerCase()), from, to, section);
  }
  @Get('profile') async profile(@Req() request: IdentityRequest, @Query('username') raw = '') {
    const username = validateUsername(raw.trim().replace(/^@/, '').toLowerCase());
    return officialDetailResponse(await officialDetails(request, username));
  }
  @Get('connected-profiles') async profiles(@Req() request: IdentityRequest) {
    const profiles = await connectedProfiles(request);
    return profiles.map(profile => ({ ...profile, imageUrl: typeof profile.imageUrl === 'string' && profile.imageUrl.startsWith('data:image/webp;base64,') ? profile.imageUrl : profile.imageUrl
      ? `/api/assets/instagram-official/avatar?connected=1&username=${encodeURIComponent(profile.username)}&version=${encodeURIComponent(typeof profile.fetchedAt === 'string' ? profile.fetchedAt : '')}` : null }));
  }
  @Get('lookup') async lookup(@Req() request: IdentityRequest, @Query('username') raw = '') {
    const username = validateUsername(raw.trim().replace(/^@/, '').toLowerCase());
    const profile = await officialProfile(request, username);
    return { ...profile, imageUrl: profile.imageUrl?.startsWith('data:image/webp;base64,') ? profile.imageUrl : profile.imageUrl ? `/api/assets/instagram-official/avatar?username=${encodeURIComponent(username)}&version=${encodeURIComponent(profile.fetchedAt)}` : null };
  }
}
