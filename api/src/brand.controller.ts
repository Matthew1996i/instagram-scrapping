import { accessFilter, visibleProfileUsernames } from './workspace-access';
import { IdentityGuard, type IdentityRequest } from './identity.guard';
import { publicationPerformance } from './publication-performance';
import { BadRequestException, Body, Controller, Delete, Get, Headers, NotFoundException, Param, Post, Put, Query, Req, UnauthorizedException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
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

type Brand = { _id: string; name: string; usernames: string[]; updatedAt: string; configurationId?: string };
type BrandConfiguration = Brand & { workspaceId: string };
type BrandSelection = { _id: string; configurationId: string | null };
@Controller('brand')
export class BrandController {
  constructor(private readonly store: RegistrationDatabaseService, private readonly reader: ReadDatabaseService,
    private readonly monitoring: MonitoringReadService, private readonly identity: IdentityGuard) {}
  private authorize(key?: string) {
    if (!key || key !== process.env.API_KEY) throw new UnauthorizedException('Invalid API key');
  }
  private id(ownerId: string) { return `brand:${ownerId}`; }
  private requireWorkspaceStorage() {
    if (process.env.API_READ_ONLY === 'true' &&
      (process.env.REGISTRATION_MONGODB_URI || process.env.MONGODB_URI) === process.env.API_MONGODB_URI)
      throw new BadRequestException('Workspace storage must be separate from the read-only source');
  }
  private async readBrand(identity: IdentityRequest['identity'], requestedConfiguration?: string) {
    const selection = requestedConfiguration ? { _id: '', configurationId: requestedConfiguration === 'legacy' ? `${identity.workspace.id}:legacy` : requestedConfiguration }
      : await this.store.database.collection<BrandSelection>('brand_configuration_selections').findOne({ _id: `${identity.workspace.id}:${identity.id}` });
    if (selection && !selection.configurationId) return null;
    const configuration = selection?.configurationId ? await this.store.database.collection<BrandConfiguration>('brand_configurations').findOne({ _id: selection.configurationId, workspaceId: identity.workspace.id }) : null;
    let brand: Brand | null = selection ? configuration ? { ...configuration, configurationId: configuration._id } : null
      : await this.store.database.collection<Brand>('brand_workspaces').findOne({ _id: this.id(identity.workspace.id) });
    if (requestedConfiguration === 'legacy' && !brand)
      brand = await this.store.database.collection<Brand>('brand_workspaces').findOne({ _id: this.id(identity.workspace.id), configurationId: { $exists: false } });
    if (!selection && brand && !brand.configurationId) {
      const legacy = await this.store.database.collection<BrandConfiguration>('brand_configurations').findOne({ _id: `${identity.workspace.id}:legacy`, workspaceId: identity.workspace.id });
      if (legacy) brand = { ...legacy, configurationId: legacy._id };
    }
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
  @Get('configurations')
  async configurations(@Req() request: IdentityRequest, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    const workspaceId = request.identity.workspace.id;
    const configurations = await this.store.database.collection<BrandConfiguration>('brand_configurations').find({ workspaceId }).sort({ name: 1 }).toArray();
    const current = await this.readBrand(request.identity);
    if (current && !current.configurationId && !configurations.some(configuration => configuration._id === `${workspaceId}:legacy`))
      configurations.unshift({ ...current, _id: `${workspaceId}:legacy`, workspaceId });
    const visible = new Set(await visibleProfileUsernames(this.reader, request.identity.workspace));
    return configurations.filter(configuration => configuration.usernames.every(username => visible.has(username)));
  }
  @Post('configurations')
  async createConfiguration(@Req() request: IdentityRequest, @Body() body: unknown, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    return this.writeConfiguration(request, body, true);
  }
  @Post('configurations/:id/activate')
  async activateConfiguration(@Req() request: IdentityRequest, @Param('id') id: string, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    this.requireWorkspaceStorage();
    const workspaceId = request.identity.workspace.id;
    const configuration = await this.store.database.collection<BrandConfiguration>('brand_configurations').findOne({ _id: id, workspaceId });
    if (!configuration) {
      const current = await this.readBrand(request.identity);
      if (id === `${workspaceId}:legacy` && current && !current.configurationId) return current;
      throw new NotFoundException('Configuração não encontrada.');
    }
    for (const username of configuration.usernames) await this.identity.requireProfile(request.identity, username);
    const brand: Brand = { _id: this.id(workspaceId), name: configuration.name, usernames: configuration.usernames,
      updatedAt: new Date().toISOString(), configurationId: id };
    await this.store.database.collection<BrandSelection>('brand_configuration_selections').updateOne({ _id: `${workspaceId}:${request.identity.id}` },
      { $set: { configurationId: id } }, { upsert: true });
    return brand;
  }
  @Put('configurations/:id')
  async updateConfiguration(@Req() request: IdentityRequest, @Param('id') id: string, @Body() body: unknown, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    return this.writeConfiguration(request, body, false, id);
  }
  @Delete('configurations/:id')
  async deleteConfiguration(@Req() request: IdentityRequest, @Param('id') id: string, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    this.requireWorkspaceStorage();
    const workspaceId = request.identity.workspace.id;
    const result = await this.store.database.collection<BrandConfiguration>('brand_configurations').deleteOne({ _id: id, workspaceId });
    const current = await this.store.database.collection<Brand>('brand_workspaces').findOne({ _id: this.id(workspaceId) });
    const legacy = id === `${workspaceId}:legacy` && current && !current.configurationId;
    if (!result.deletedCount && !legacy) throw new NotFoundException('Configuração não encontrada.');
    if (legacy || current?.configurationId === id) await this.store.database.collection<Brand>('brand_workspaces').deleteOne({ _id: this.id(workspaceId),
      ...(legacy ? { configurationId: { $exists: false } } : { configurationId: id }) });
    await this.store.database.collection<BrandSelection>('brand_configuration_selections').updateMany({ _id: { $regex: `^${workspaceId}:` }, configurationId: id },
      { $set: { configurationId: null } });
    return { deleted: true };
  }
  @Put()
  async save(@Req() request: IdentityRequest, @Body() body: unknown, @Headers('x-api-key') key?: string) {
    this.authorize(key);
    return this.writeConfiguration(request, body, false);
  }
  private async writeConfiguration(request: IdentityRequest, body: unknown, create: boolean, editingId?: string) {
    const value = body as Partial<Brand> | null;
    if (!value || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 100 ||
      !Array.isArray(value.usernames) || !value.usernames.length || value.usernames.length > 20 ||
      value.usernames.some(username => typeof username !== 'string')) throw new BadRequestException('Invalid brand');
    const usernames = [...new Set(value.usernames.map(username => validateUsername(username.trim().replace(/^@/, '').toLowerCase())))].sort();
    for (const username of usernames) await this.identity.requireProfile(request.identity, username);
    const registered = await this.reader.models.subscriptions.countDocuments({ ...accessFilter(request.identity.workspace), username: { $in: usernames } });
    if (registered !== usernames.length) throw new BadRequestException('Choose registered profiles');
    // Workspace settings are local during production read-only tests; never use the production reader to write.
    this.requireWorkspaceStorage();
    const workspaceId = request.identity.workspace.id;
    const stored = editingId ? await this.store.database.collection<BrandConfiguration>('brand_configurations').findOne({ _id: editingId, workspaceId }) : null;
    const current = editingId ? stored ? { ...stored, configurationId: editingId } : editingId === `${workspaceId}:legacy`
      ? await this.store.database.collection<Brand>('brand_workspaces').findOne({ _id: this.id(workspaceId) }) : null : await this.readBrand(request.identity);
    if (!create && !current) throw new NotFoundException('Configuração não encontrada.');
    if (current && !current.configurationId) await this.store.database.collection<BrandConfiguration>('brand_configurations').updateOne(
      { _id: `${workspaceId}:legacy`, workspaceId }, { $setOnInsert: { name: current.name, usernames: current.usernames, updatedAt: current.updatedAt } }, { upsert: true });
    const configurationId = create ? randomUUID() : current!.configurationId || `${workspaceId}:legacy`;
    const brand: Brand = { _id: this.id(workspaceId), name: value.name.trim(), usernames, updatedAt: new Date().toISOString(), configurationId };
    await this.store.database.collection<BrandConfiguration>('brand_configurations').replaceOne({ _id: configurationId, workspaceId },
      { name: brand.name, usernames: brand.usernames, updatedAt: brand.updatedAt, workspaceId }, { upsert: true });
    if (!editingId) await this.store.database.collection<BrandSelection>('brand_configuration_selections').updateOne({ _id: `${workspaceId}:${request.identity.id}` },
      { $set: { configurationId } }, { upsert: true });
    return brand;
  }
  @Get('publications/performance')
  async performance(@Req() request: IdentityRequest, @Headers('x-api-key') key?: string, @Query('from') from?: string, @Query('to') to?: string, @Query('unit') rawUnit?: string, @Query('allTime') allTime?: string, @Query('configurationId') configurationId?: string) {
    this.authorize(key);
    const brand = await this.readBrand(request.identity, configurationId);
    if (!brand) throw new NotFoundException('Configure the brand first');
    const range = allTime === 'true' ? { from: new Date(0), to: new Date() } : audienceRange(from, to), unit = rawUnit ? validateUsername(rawUnit) : null;
    if (unit && !brand.usernames.includes(unit)) throw new BadRequestException('Unit does not belong to this brand');
    return publicationPerformance(this.reader, unit ? [unit] : brand.usernames, range, allTime === 'true');
  }
  @Get('audience')
  async audience(@Req() request: IdentityRequest, @Headers('x-api-key') key?: string, @Query('from') from?: string, @Query('to') to?: string,
    @Query('unit') rawUnit?: string, @Query('comparisonTo') comparisonTo?: string, @Query('configurationId') configurationId?: string) {
    this.authorize(key);
    const brand = await this.readBrand(request.identity, configurationId);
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
