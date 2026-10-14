import { accessFilter, visibleProfileUsernames } from './workspace-access';
import { IdentityGuard, type IdentityRequest } from './identity.guard';
import { publicationPerformance } from './publication-performance';
import { BadRequestException, Body, Controller, Get, Headers, NotFoundException, Put, Query, Req, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { RegistrationDatabaseService } from './registration-database.service';
import { ReadDatabaseService } from './read-database.service';
import { MonitoringReadService } from './monitoring-read.service';
import { validateUsername } from './config';
import { audienceRange } from './profile-audience';
import { cacheId } from './jev-period-analysis';
import { periodDataCache } from './period-data-cache';
import { profilePeriod } from './profile-period';
import { consolidateBrand } from './brand-audience';
import { questionResponses } from './question-responses';

type Brand = { _id: string; name: string; usernames: string[]; updatedAt: string };
@Controller('brand')
export class BrandController {
  constructor(private readonly store: RegistrationDatabaseService, private readonly reader: ReadDatabaseService,
    private readonly monitoring: MonitoringReadService, private readonly identity: IdentityGuard) {}
  private authorize(key?: string) {
    if (!key || key !== process.env.API_KEY) throw new UnauthorizedException('Invalid API key');
  }
  private id(ownerId: string) { return `brand:${ownerId}`; }
  private async readBrand(identity: IdentityRequest['identity']) {
    const brand = await this.store.database.collection<Brand>('brand_workspaces').findOne({ _id: this.id(identity.workspace.id) });
    if (brand) {
      const visible = new Set(await visibleProfileUsernames(this.reader, identity.workspace));
      brand.usernames = brand.usernames.filter(username => visible.has(username));
      if (!brand.usernames.length) return null;
    }
    return brand;
  }
  @Get()
  async configuration(@Req() request: IdentityRequest, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    return { brand: await this.readBrand(request.identity) };
  }
  @Put()
  async save(@Req() request: IdentityRequest, @Body() body: unknown, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    const value = body as Partial<Brand> | null;
    if (!value || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 100 ||
      !Array.isArray(value.usernames) || !value.usernames.length || value.usernames.length > 20 ||
      value.usernames.some(username => typeof username !== 'string')) throw new BadRequestException('Invalid brand');
    const usernames = [...new Set(value.usernames.map(username => validateUsername(username.trim().replace(/^@/, '').toLowerCase())))].sort();
    for (const username of usernames) await this.identity.requireProfile(request.identity, username);
    const registered = await this.reader.models.subscriptions.countDocuments({ ...accessFilter(request.identity.workspace), username: { $in: usernames } });
    if (registered !== usernames.length) throw new BadRequestException('Choose registered profiles');
    // Workspace settings are local during production read-only tests; never use the production reader to write.
    if (process.env.API_READ_ONLY === 'true' &&
      (process.env.REGISTRATION_MONGODB_URI || process.env.MONGODB_URI) === process.env.API_MONGODB_URI)
      throw new BadRequestException('Workspace storage must be separate from the read-only source');
    const brand = { _id: this.id(request.identity.workspace.id), name: value.name.trim(), usernames, updatedAt: new Date().toISOString() };
    await this.store.database.collection<Brand>('brand_workspaces').replaceOne({ _id: this.id(request.identity.workspace.id) }, brand, { upsert: true });
    return brand;
  }
  @Get('publications/performance')
  async performance(@Req() request: IdentityRequest, @Headers('x-api-key') key?: string, @Query('from') from?: string, @Query('to') to?: string, @Query('unit') rawUnit?: string) {
    this.authorize(key);
    const brand = await this.readBrand(request.identity);
    if (!brand) throw new NotFoundException('Configure the brand first');
    const range = audienceRange(from, to), unit = rawUnit ? validateUsername(rawUnit) : null;
    if (unit && !brand.usernames.includes(unit)) throw new BadRequestException('Unit does not belong to this brand');
    return publicationPerformance(this.reader, unit ? [unit] : brand.usernames, range);
  }
  @Get('audience')
  async audience(@Req() request: IdentityRequest, @Headers('x-api-key') key?: string, @Query('from') from?: string, @Query('to') to?: string,
    @Query('unit') rawUnit?: string, @Query('comparisonTo') comparisonTo?: string) {
    this.authorize(key);
    const brand = await this.readBrand(request.identity);
    if (!brand) throw new NotFoundException('Configure the brand first');
    const range = audienceRange(from, to, comparisonTo), unit = rawUnit ? validateUsername(rawUnit) : null;
    if (unit && !brand.usernames.includes(unit)) throw new BadRequestException('Unit does not belong to this brand');
    const selected = unit ? [unit] : brand.usernames;
    const scope = createHash('sha256').update(JSON.stringify(brand.usernames)).digest('hex').slice(0, 16);
    const id = `brand-v4:${request.identity.workspace.id}:${scope}:${cacheId(unit || 'all', range)}`;
    const result = await periodDataCache(this.store.database.collection('audience_period_dashboard'), id, async () => {
      const units: Array<{ username: string; data: Awaited<ReturnType<typeof profilePeriod>> }> = [];
      // Bound database/provider work when a brand has many profiles.
      for (let offset = 0; offset < selected.length; offset += 2) units.push(...await Promise.all(selected.slice(offset, offset + 2).map(async username =>
        ({ username, data: await profilePeriod(this.reader, this.store, this.monitoring, username, range, true) }))));
      const data = consolidateBrand(units, brand.usernames, range);
      const questions = await questionResponses(this.reader, unit || brand.usernames[0], range, data.comments.map(comment => ({
        _id: comment.id, shortcode: comment.shortcode, eventAt: new Date(comment.createdAt),
        question: comment.question, responders: brand.usernames })));
      return { ...data, questions, units: selected, brand: brand.name };
    });
    return { ...result, brand: brand.name };
  }
}
