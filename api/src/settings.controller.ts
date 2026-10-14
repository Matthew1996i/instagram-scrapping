import { BadRequestException, Body, Controller, Delete, Get, Headers, NotFoundException, Param, Post, UnauthorizedException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { RegistrationDatabaseService } from './registration-database.service';
import { validateUsername } from './config';
import { encryptJevKey } from './jev-credentials';
import { requireWritable } from './read-only-mode';

@Controller()
export class SettingsController {
  constructor(private readonly store: RegistrationDatabaseService) {}
  private authorize(key?: string) {
    if (!key || key !== process.env.API_KEY) throw new UnauthorizedException('Invalid API key');
  }
  private async status() {
    const configured = await this.store.database.collection('settings').findOne({ _id: 'jev_credentials' } as any);
    return { configured: Boolean(configured?.encrypted || process.env.TYPESAFE_API_KEY),
      source: configured?.encrypted ? 'dashboard' : process.env.TYPESAFE_API_KEY ? 'environment' : null,
      updatedAt: configured?.updatedAt ?? null };
  }
  @Get('settings/jev')
  get(@Headers('x-api-key') key?: string) { this.authorize(key); return this.status(); }
  @Post('settings/jev')
  async save(@Body() body: unknown, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    requireWritable();
    const value = body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>).key : undefined;
    if (typeof value !== 'string' || value.trim().length < 12 || value.trim().length > 512 || /\s/.test(value))
      throw new BadRequestException('JEV API key must have 12 to 512 characters without whitespace');
    await this.store.database.collection('settings').updateOne({ _id: 'jev_credentials' } as any,
      { $set: { encrypted: encryptJevKey(value.trim()), updatedAt: new Date().toISOString() } }, { upsert: true });
    const registrations = await this.store.database.collection('registered_profiles').find({ enabled: true }).toArray();
    for (const registration of registrations) await this.analysisEvent(String(registration.username), 'initial');
    return this.status();
  }
  @Delete('settings/jev')
  async clear(@Headers('x-api-key') key?: string) {
    this.authorize(key);
    requireWritable();
    await this.store.database.collection('settings').deleteOne({ _id: 'jev_credentials' } as any);
    return this.status();
  }
  @Post('registered-profiles/:username/analyze')
  analyze(@Param('username') raw: string, @Headers('x-api-key') key?: string) {
    this.authorize(key); return this.analysisEvent(validateUsername(raw), 'manual');
  }
  private async analysisEvent(username: string, origin: 'initial' | 'manual') {
    requireWritable();
    const registration = await this.store.database.collection('registered_profiles').findOne({
      _id: `instagram:${username}`, enabled: true } as any);
    if (!registration) throw new NotFoundException('Registered profile not found');
    const messageId = randomUUID();
    await this.store.database.collection('scraping_events').insertOne({ _id: messageId, messageId,
      username, generation: registration.initial_message_id, type: 'analysis.requested', origin,
      createdAt: new Date().toISOString() } as any);
    return { id: messageId, state: 'queued' };
  }
}
