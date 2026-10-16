import { CanActivate, ExecutionContext, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ReadDatabaseService } from './read-database.service';
import { validateShortcode, validateUsername } from './config';
import { hasPermission, legacyProfileAccessFilter, visibleProfileUsernames, workspaceFilter, type Permission, type WorkspaceAccess } from './workspace-access';
import { readOnlyMode } from './read-only-mode';
import { resolveRegisteredProfileUsername } from './profile-identity';

export type IdentityRequest = {
  identity: { id: string; email: string; name: string; workspace: WorkspaceAccess };
  headers: Record<string, string | undefined>; method: string; route?: { path: string };
  params: Record<string, string>; query: Record<string, unknown>; body?: Record<string, unknown>;
};
@Injectable()
export class IdentityGuard implements CanActivate {
  constructor(private readonly database: ReadDatabaseService) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<IdentityRequest>(), route = request.route?.path;
    if (route === '/health' || route === '/metrics') return true;
    if (!request.headers['x-api-key'] || request.headers['x-api-key'] !== process.env.API_KEY)
      throw new UnauthorizedException('Invalid API key');
    const authorization = request.headers.authorization;
    if (!authorization || !/^Bearer [A-Za-z0-9_-]{43}$/.test(authorization)) throw new UnauthorizedException('Login required');
    let result: Response;
    try {
      result = await fetch(`${process.env.IAM_URL || 'http://127.0.0.1:3005'}/auth/me`, {
        headers: { authorization, ...(request.headers['x-workspace-id'] ? { 'x-workspace-id': request.headers['x-workspace-id']! } : {}) }, signal: AbortSignal.timeout(5000), cache: 'no-store', redirect: 'error',
      });
    } catch { throw new ServiceUnavailableException('Identity service unavailable'); }
    if (result.status === 401) throw new UnauthorizedException('Session expired');
    if (result.status === 403) throw new ForbiddenException('Sem acesso a este workspace.');
    if (!result.ok) throw new ServiceUnavailableException('Identity service unavailable');
    const payload = await result.json() as { user?: IdentityRequest['identity']; workspace?: WorkspaceAccess };
    if (!payload.user || typeof payload.user.id !== 'string' || !/^[a-f0-9-]{36}$/.test(payload.user.id))
      throw new ServiceUnavailableException('Invalid identity response');
    if (!payload.workspace || !Array.isArray(payload.workspace.grants)) throw new ServiceUnavailableException('Invalid workspace response');
    request.identity = { ...payload.user, workspace: payload.workspace };
    await this.authorizeResource(request);
    return true;
  }
  private registrations() { return this.database.collection('profile_subscriptions'); }
  async requireProfile(identity: IdentityRequest['identity'], raw: string, permission: Permission = 'profiles:view') {
    const username = validateUsername(raw);
    if (!hasPermission(identity.workspace, permission, username)) throw new NotFoundException('Registered profile not found');
    if (await this.registrations().findOne({ username, ...workspaceFilter(identity.workspace) } as never)) return;
    if (readOnlyMode() && permission === 'profiles:view' && await this.database.collection('registered_profiles').findOne({
      $and: [{ _id: `instagram:${username}` }, legacyProfileAccessFilter(identity.workspace, permission)],
    } as never)) return;
    throw new NotFoundException('Registered profile not found');
  }
  async requirePost(identity: IdentityRequest['identity'], raw: string) {
    const shortcode = validateShortcode(raw);
    const usernames = await visibleProfileUsernames(this.database, identity.workspace);
    if (!usernames.length || !await this.database.collection('posts').findOne({ _id: shortcode,
      sourceKeys: { $in: usernames.map(username => `profile:${username}`) } } as never))
      throw new NotFoundException('Post not found');
  }
  private async authorizeResource(request: IdentityRequest) {
    const route = request.route?.path || '', identity = request.identity, workspace = identity.workspace;
    if (route === '/instagram-official/connected-profiles') {
      if (!workspace.grants.some(grant => grant.permissions.includes('profiles:view')))
        throw new ForbiddenException('Sem permissão para consultar perfis.');
      return;
    }
    if (route.startsWith('/instagram-official/')) {
      const username = validateUsername(typeof request.query.username === 'string' ? request.query.username.trim().replace(/^@/, '').toLowerCase() : '');
      if (['/instagram-official/profile', '/instagram-official/media', '/instagram-official/insights', '/instagram-official/demographics', '/instagram-official/comments', '/instagram-official/comment-sentiment', '/instagram-official/stories', '/instagram-official/story-media'].includes(route) ? !hasPermission(workspace, 'profiles:view', username)
        : !hasPermission(workspace, 'profiles:create', username) && !(route.endsWith('/avatar') && hasPermission(workspace, 'profiles:view', username))) throw new ForbiddenException('Sem permissão para pesquisar perfis.');
      return;
    }
    if (route.startsWith('/connections/instagram')) {
      const actions = route.endsWith('/callback') ? ['create', 'update'] : [request.method === 'GET' ? 'read'
        : request.method === 'DELETE' ? 'delete' : route.endsWith('/reconnect') ? 'update' : 'create'];
      if (!workspace.grants.some(grant => grant.profiles === null && actions.some(action => grant.permissions.includes(`connections:${action}` as Permission))))
        throw new ForbiddenException('Sem permissão para esta ação nas conexões.');
      return;
    }
    if (request.params.username) {
      const permission: Permission = request.method === 'DELETE' ? 'profiles:delete' : request.method === 'PATCH' ? 'profiles:update'
        : request.method === 'POST' ? 'analysis:run' : 'profiles:view';
      return this.requireProfile(identity, request.params.username, permission);
    }
    if (request.params.shortcode) return this.requirePost(identity, request.params.shortcode);
    if (route === '/monitoring/live' || route === '/monitoring/authorization') {
      if (!workspace.grants.some(grant => grant.permissions.includes('profiles:view'))) throw new ForbiddenException('Sem permissão para consultar perfis.');
      return;
    }
    if (route === '/registered-profiles') {
      if (request.method === 'POST' && typeof request.body?.username === 'string') {
        const username = validateUsername(request.body.username.trim().replace(/^@/, '').toLowerCase());
        const canonical = request.body.enabled === false ? username : await resolveRegisteredProfileUsername(this.database, username);
        if (!hasPermission(workspace, request.body.enabled === false ? 'profiles:update' : 'profiles:create', canonical)) throw new ForbiddenException('Sem permissão para cadastrar ou alterar perfis.');
        if (request.body.enabled === false && !await this.registrations().findOne({ username, ...workspaceFilter(workspace) } as never))
          throw new NotFoundException('Registered profile not found');
      }
      return;
    }
    if (route === '/images') {
      if (typeof request.query.post === 'string') return this.requirePost(identity, request.query.post);
      const src = request.query.src;
      if (typeof src !== 'string') throw new NotFoundException('Image not found');
      const names = await visibleProfileUsernames(this.database, workspace);
      const avatar = await this.database.collection('profiles').findOne({ _id: { $in: names }, imageUrl: src } as never);
      const account = await this.database.collection('accounts').findOne({ username: { $in: names }, profilePictureUrl: src });
      const post = await this.database.collection('posts').findOne({ sourceKeys: { $in: names.map(name => `profile:${name}`) },
        $or: ['media.imageUrl', 'media.assets.imageUrl', 'publishedSnapshot.media.imageUrl', 'publishedSnapshot.media.assets.imageUrl', 'preview.imageUrl'].map(field => ({ [field]: src })) });
      if (!avatar && !account && !post) throw new NotFoundException('Image not found');
      return;
    }
    if (route.startsWith('/brand')) {
      if (request.method === 'GET' && !workspace.grants.some(grant => grant.profiles === null &&
        (grant.permissions.includes('brand:view') || grant.permissions.includes('brand:manage'))))
        throw new ForbiddenException('Sem permissão para consultar Minha marca.');
      if (request.method !== 'GET') {
        const action = request.method === 'DELETE' ? 'delete' : route.endsWith('/activate') ? 'select' : request.method === 'POST' ? 'create' : 'update';
        if (!workspace.grants.some(grant => grant.profiles === null &&
          (grant.permissions.includes(`brand:${action}`) || action !== 'delete' && grant.permissions.includes('brand:manage'))))
          throw new ForbiddenException('Sem permissão para esta ação nas configurações da marca.');
      }
      return;
    }
    if (route === '/settings/jev') {
      throw new ForbiddenException('Provider configuration is managed by the operator');
    }
    if (route === '/monitors/accounts' || route === '/collections' || route === '/jobs')
      throw new ForbiddenException('Operational resources are unavailable for workspace accounts');
    if (route.startsWith('/monitors/accounts/')) {
      for (const id of [request.params.id, request.params.otherId].filter(Boolean)) {
        const monitor = await this.database.collection('monitors').findOne({ id, kind: 'profile' });
        if (!monitor?.username) throw new NotFoundException('Monitor not found');
        await this.requireProfile(identity, String(monitor.username));
      }
      return;
    }
    if (route === '/jobs/:id') {
      const job = await this.database.collection('jobs').findOne({ _id: request.params.id } as never);
      const event = job ? null : await this.database.collection('scraping_events').findOne({ _id: request.params.id, type: 'analysis.requested' } as never);
      const username = job?.account || (['profile', 'profile_posts', 'metrics', 'analysis', 'social'].includes(job?.kind) ? job?.target : undefined) || event?.username;
      if (!username) throw new NotFoundException('Job not found');
      return this.requireProfile(identity, String(username));
    }
    // Global feeds, terms and operational endpoints have no user ownership model.
    throw new ForbiddenException('Resource unavailable for this account');
  }
}
