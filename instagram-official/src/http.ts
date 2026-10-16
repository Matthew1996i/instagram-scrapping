import type { IncomingMessage, ServerResponse } from 'node:http';
import { authorize } from './access';
import { ConnectionError, type Identity } from './types';
import type { ConnectionsService } from './connections';
import type { MetricsService } from './metrics-service';
import type { StoriesService } from './stories-service';
import type { CommentsService } from './comments-service';
import type { ProfileDiscovery } from './profile-discovery';

const readBody = async (request: IncomingMessage): Promise<Record<string, unknown>> => {
  if (!request.headers['content-type']?.startsWith('application/json')) throw new ConnectionError(415, 'Use application/json.');
  let size = 0; const chunks: Buffer[] = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 8192) throw new ConnectionError(413, 'Requisição muito grande.');
    chunks.push(chunk);
  }
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid body');
    return value as Record<string, unknown>;
  } catch { throw new ConnectionError(400, 'Dados inválidos.'); }
};
export const connectionHandler = (service: ConnectionsService, health: () => Promise<boolean>, limit: (identity: Identity) => Promise<boolean>, discovery?: ProfileDiscovery, metrics?: MetricsService, stories?: StoriesService, comments?: CommentsService) =>
  async (request: IncomingMessage, response: ServerResponse) => {
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store'); response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      const url = new URL(request.url || '/', 'http://official'), path = url.pathname, method = request.method;
      if (path === '/health' && method === 'GET') {
        const ready = await health(); response.statusCode = ready ? 200 : 503;
        response.end(JSON.stringify({ status: ready ? 'ok' : 'unavailable' })); return;
      }
      if (path === '/monitoring-authorization' && method === 'GET') {
        const identity = await authorize(request.headers, 'profile-list');
        response.end(JSON.stringify(await service.monitoringStatus(identity))); return;
      }
      if (path === '/connected-profiles' && method === 'GET' && discovery) {
        const identity = await authorize(request.headers, 'profile-list');
        if (!await limit(identity)) throw new ConnectionError(429, 'Aguarde um minuto e tente novamente.');
        response.end(JSON.stringify(await discovery.list(identity))); return;
      }
      const comment = /^\/profile-comments\/([a-z0-9._]{1,30})$/.exec(path);
      if (comment && method === 'GET' && comments) {
        const identity = await authorize(request.headers, 'profile', fetch, comment[1]);
        if (!await limit(identity)) throw new ConnectionError(429, 'Aguarde um minuto e tente novamente.');
        response.end(JSON.stringify(await comments.read(identity, comment[1], url.searchParams.get('from') || '', url.searchParams.get('to') || ''))); return;
      }
      const story = /^\/(profile-stories|story-image)\/([a-z0-9._]{1,30})(?:\/(\d{1,40}))?$/.exec(path);
      if (story && method === 'GET' && stories) {
        const identity = await authorize(request.headers, 'profile', fetch, story[2]);
        if (!await limit(identity)) throw new ConnectionError(429, 'Aguarde um minuto e tente novamente.');
        response.end(JSON.stringify(story[1] === 'story-image' && story[3] ? await stories.image(identity, story[2], story[3]) : await stories.read(identity, story[2], url.searchParams.get('from') || new Date(Date.now() - 7 * 86400000).toISOString(), url.searchParams.get('to') || new Date().toISOString()))); return;
      }
      const demographics = /^\/profile-demographics\/([a-z0-9._]{1,30})$/.exec(path);
      if (demographics && method === 'GET' && metrics) {
        const identity = await authorize(request.headers, 'profile', fetch, demographics[1]);
        if (!await limit(identity)) throw new ConnectionError(429, 'Aguarde um minuto e tente novamente.');
        response.end(JSON.stringify(await metrics.demographics(identity, demographics[1], url.searchParams.get('audience') || 'engaged',
          url.searchParams.get('timeframe') || 'this_week'))); return;
      }
      const insight = /^\/profile-insights\/([a-z0-9._]{1,30})$/.exec(path);
      if (insight && method === 'GET' && metrics) {
        const identity = await authorize(request.headers, 'profile', fetch, insight[1]);
        if (!await limit(identity)) throw new ConnectionError(429, 'Aguarde um minuto e tente novamente.');
        response.end(JSON.stringify(await metrics.read(identity, insight[1], url.searchParams.get('from') || '', url.searchParams.get('to') || '', url.searchParams.get('section') || 'all'))); return;
      }
      const detail = /^\/profile-(details|media)\/([a-z0-9._]{1,30})$/.exec(path);
      if (detail && method === 'GET' && discovery) {
        const identity = await authorize(request.headers, 'profile', fetch, detail[2]);
        if (!identity.permissions.includes('profiles:view')) throw new ConnectionError(403, 'Sem permissão para consultar o perfil.');
        if (!await limit(identity)) throw new ConnectionError(429, 'Aguarde um minuto e tente novamente.');
        response.end(JSON.stringify(await (detail[1] === 'media' ? discovery.mediaDetail(identity, detail[2]) : discovery.detail(identity, detail[2])))); return;
      }
      const profile = /^\/profiles\/([a-z0-9._]{1,30})$/.exec(path);
      if (profile && method === 'GET' && discovery) {
        const identity = await authorize(request.headers, 'profile', fetch, profile[1]);
        if (!await limit(identity)) throw new ConnectionError(429, 'Aguarde um minuto e tente novamente.');
        response.end(JSON.stringify(await discovery.lookup(identity, profile[1], url.searchParams.get('persist') === 'true'))); return;
      }
      const monitoringConnection = /^\/connections\/instagram\/([a-f0-9-]{36})\/monitoring$/.exec(path);
      if (monitoringConnection && method === 'DELETE') {
        const identity = await authorize(request.headers, 'delete');
        response.end(JSON.stringify(await service.disconnectMonitoring(identity, monitoringConnection[1]))); return;
      }
      const match = /^\/connections\/instagram(?:\/(authorize|callback|[a-f0-9-]{36})(?:\/(reconnect))?)?$/.exec(path);
      const id = match?.[1], reconnect = match?.[2];
      const valid = !!match && (method === 'GET' && !id || method === 'POST' && (id === 'authorize' || id === 'callback' || !!reconnect)
        || method === 'DELETE' && !!id && !['authorize', 'callback'].includes(id) && !reconnect);
      if (!valid) throw new ConnectionError(404, 'Rota não encontrada.');
      const action = method === 'GET' ? 'read' : method === 'DELETE' ? 'delete' : id === 'callback' ? 'callback' : reconnect ? 'update' : 'create';
      const identity = await authorize(request.headers, action);
      if (!await limit(identity)) { response.setHeader('Retry-After', '60'); throw new ConnectionError(429, 'Aguarde um minuto e tente novamente.'); }
      const result = method === 'GET' ? await service.list(identity) : method === 'DELETE' ? await service.disconnect(identity, id!)
        : id === 'callback' ? await service.complete(identity, await readBody(request)) : await service.authorize(identity, reconnect ? id : undefined, (await readBody(request)).provider === 'discovery' ? 'discovery' : 'instagram');
      response.end(JSON.stringify(result));
    } catch (error) {
      response.statusCode = error instanceof ConnectionError ? error.status : 503;
      if (request.url === '/connections/instagram/callback') console.warn(JSON.stringify({ event: 'connection_authorization_failed', status: response.statusCode, reason: error instanceof ConnectionError ? error.reason || 'authorization_failed' : 'service_unavailable' }));
      response.end(JSON.stringify({ message: error instanceof ConnectionError ? error.message : 'Integração indisponível. Tente novamente.',
        ...(error instanceof ConnectionError ? { reason: error.reason, monitoring: error.monitoring } : {}) }));
    }
  };
