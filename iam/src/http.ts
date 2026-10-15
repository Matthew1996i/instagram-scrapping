import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { IdentityError, IdentityService } from './identity';
import type { WorkspaceService } from './workspaces';
const requireInternalKey = (request: IncomingMessage) => {
  const expected = process.env.IAM_SERVICE_KEY;
  if (!expected) throw new IdentityError(503, 'Serviço interno indisponível.');
  const supplied = request.headers['x-internal-key'];
  if (typeof supplied !== 'string' || !timingSafeEqual(createHash('sha256').update(supplied).digest(),
    createHash('sha256').update(expected).digest())) throw new IdentityError(403, 'Acesso interno negado.');
};
async function jsonBody(request: IncomingMessage): Promise<unknown> {
  if (!request.headers['content-type']?.startsWith('application/json')) throw new IdentityError(415, 'Use application/json.');
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 8192) throw new IdentityError(413, 'Requisição muito grande.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new IdentityError(400, 'JSON inválido.'); }
}
export function identityHandler(service: IdentityService, health: () => Promise<boolean>, workspaces?: WorkspaceService) {
  return async (request: IncomingMessage, response: ServerResponse) => {
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      const url = new URL(request.url || '/', 'http://iam'), path = url.pathname;
      const deletedFeed = request.method === 'GET' && path === '/internal/workspaces/deleted';
      if (deletedFeed) requireInternalKey(request);
      let result: unknown;
      const ip = request.socket.remoteAddress || 'unknown';
      if (path !== '/health') await service.limit(`http:${ip}`, undefined, 2400);
      if (request.method === 'GET' && path === '/health') {
        const healthy = await health(); response.statusCode = healthy ? 200 : 503; result = { status: healthy ? 'ok' : 'unavailable' };
      }
      else if (deletedFeed) {
        if (!workspaces) throw new IdentityError(503, 'Serviço interno indisponível.');
        result = await workspaces.deletedWorkspaces(url.searchParams.get('afterTime') ?? undefined,
          url.searchParams.get('afterId') ?? undefined);
      }
      else if (workspaces && request.method === 'POST' && path === '/workspace-invitations/preview') {
        await service.limit(`invitation-preview:${ip}`, undefined, 30);
        const body = await jsonBody(request) as Record<string, unknown>;
        result = await workspaces.previewInvitation(body?.token);
      }
      else if (request.method === 'POST' && ['/auth/register', '/auth/login', '/auth/forgot-password', '/auth/reset-password'].includes(path)) {
        // Only the socket address is trusted, never a client-supplied forwarding header.
        await service.limit(ip);
        const body = await jsonBody(request);
        const email = body && typeof body === 'object' ? (body as Record<string, unknown>).email : undefined;
        if (typeof email === 'string' && email.length <= 254) await service.limit(`account:${email.trim().toLowerCase()}`, undefined, 10);
        result = path === '/auth/register' ? await service.register(body) : path === '/auth/login' ? await service.login(body)
          : path === '/auth/forgot-password' ? await service.forgotPassword(body) : await service.resetPassword(body);
        response.statusCode = path === '/auth/register' ? 201 : 200;
      } else if (request.method === 'PATCH' && path === '/auth/me') {
        const user = await service.authenticate(request.headers.authorization);
        await service.limit(`profile-update:${user.id}`, undefined, 10);
        result = await service.updateProfile(request.headers.authorization, await jsonBody(request));
      } else if (request.method === 'GET' && path === '/auth/me') {
        const user = await service.authenticate(request.headers.authorization);
        const selected = request.headers['x-workspace-id'];
        result = { user, ...(workspaces ? { workspace: await workspaces.context(user, typeof selected === 'string' ? selected : undefined) } : {}) };
      }
      else if (request.method === 'POST' && path === '/auth/logout') { await service.logout(request.headers.authorization); result = { loggedOut: true }; }
      else if (workspaces && (path === '/workspaces' || path.startsWith('/workspaces/') || path === '/workspace-invitations/accept')) {
        const user = await service.authenticate(request.headers.authorization);
        if (request.method !== 'GET') await service.limit(`workspace:${user.id}`, undefined, 60);
        if (path === '/workspaces' && request.method === 'GET') result = { workspaces: await workspaces.list(user) };
        else if (path === '/workspaces' && request.method === 'POST') { response.statusCode = 201; result = await workspaces.create(user, await jsonBody(request)); }
        else if (path === '/workspace-invitations/accept' && request.method === 'POST') {
          const body = await jsonBody(request) as Record<string, unknown>; result = await workspaces.accept(user, body?.token);
        } else {
          const match = /^\/workspaces\/([a-f0-9-]{36})(?:\/(roles|groups|members|invitations)(?:\/([a-f0-9-]{36}))?)?$/.exec(path);
          if (!match) throw new IdentityError(404, 'Rota não encontrada.');
          if (request.method === 'PUT' && !match[2]) result = await workspaces.rename(user, match[1], await jsonBody(request));
          else if (request.method === 'DELETE' && !match[2]) result = await workspaces.deleteWorkspace(user, match[1], await jsonBody(request));
          else if (request.method === 'GET' && !match[3]) result = await workspaces.management(user, match[1], match[2]);
          else result = await workspaces.mutate(user, match[1], match[2], request.method || '', match[3],
            ['POST', 'PUT'].includes(request.method || '') ? await jsonBody(request) as Record<string, unknown> : {});
        }
      }
      else throw new IdentityError(404, 'Rota não encontrada.');
      if (workspaces && path === '/auth/register') await workspaces.ensurePersonal((result as { user: { id: string; name: string } }).user);
      response.end(JSON.stringify(result));
    } catch (error) {
      response.statusCode = error instanceof IdentityError ? error.status : 503;
      if (response.statusCode === 429) response.setHeader('Retry-After', '600');
      response.end(JSON.stringify({ message: error instanceof IdentityError ? error.message : 'Serviço indisponível.' }));
    }
  };
}
