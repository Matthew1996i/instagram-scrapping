import { officialProfile } from './official-profile';
import { BadRequestException, Body, Controller, Delete, Headers, Param, Patch, Post, Req, UnauthorizedException } from '@nestjs/common';
import type { IdentityRequest } from './identity.guard';
import { RegistrationDatabaseService } from './registration-database.service';
import { ProfileSubscriptionsService } from './profile-subscriptions.service';
import { validateUsername } from './config';
import { requireWritable } from './read-only-mode';

@Controller('registered-profiles')
export class RegistrationsController {
  constructor(private readonly store: RegistrationDatabaseService, private readonly subscriptions: ProfileSubscriptionsService) {}
  private authorize(key?: string) {
    if (!key || key !== process.env.API_KEY) throw new UnauthorizedException('Invalid API key');
    requireWritable();
  }
  @Post()
  async save(@Req() request: IdentityRequest, @Body() body: { username?: string; enabled?: boolean }, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    if (!body || typeof body.username !== 'string' || typeof body.enabled !== 'boolean')
      throw new BadRequestException('Invalid registration');
    const username = validateUsername(body.username.trim().replace(/^@/, '').toLowerCase());
    if (!body.enabled) return this.subscriptions.stop(request.identity.workspace, username, false);
    await officialProfile(request, username);
    const registration = await this.subscriptions.enable(request.identity, username);
    await officialProfile(request, username, true);
    return registration;
  }

  @Patch(':username')
  async correctUsername(@Req() request: IdentityRequest, @Param('username') raw: string, @Body() body: { username?: string }, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    if (!body || typeof body.username !== 'string') throw new BadRequestException('Informe um usuário válido.');
    const username = validateUsername(raw), handle = validateUsername(body.username.trim().replace(/^@/, '').toLowerCase());
    return this.subscriptions.correctUsername(request.identity.workspace, username, handle);
  }
  @Delete(':username')
  async remove(@Req() request: IdentityRequest, @Param('username') raw: string, @Headers('x-api-key') key?: string) {
    this.authorize(key); return this.subscriptions.stop(request.identity.workspace, validateUsername(raw), true);
  }
}
