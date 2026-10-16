import { Body, Controller, Delete, Get, HttpException, Param, Post, Req, ServiceUnavailableException } from '@nestjs/common';
import type { IdentityRequest } from './identity.guard';

@Controller('connections/instagram')
export class ConnectionsController {
  private async proxy(request: IdentityRequest, suffix = '', method = 'GET', body?: unknown) {
    const base = process.env.OFFICIAL_SERVICE_URL || 'http://127.0.0.1:3006';
    const key = process.env.OFFICIAL_SERVICE_KEY;
    if (!key) throw new ServiceUnavailableException('O serviço de conexões ainda não foi configurado.');
    let response: Response;
    try { response = await fetch(`${base}/connections/instagram${suffix}`, { method, cache: 'no-store', redirect: 'error',
      headers: { 'x-internal-key': key, authorization: request.headers.authorization!,
        'x-workspace-id': request.identity.workspace.id, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(90_000),
    }); } catch { throw new ServiceUnavailableException('Não foi possível conectar ao serviço de integração.'); }
    const result = await response.json().catch(() => ({ message: 'Resposta inválida do serviço de integração.' }));
    if (!response.ok) throw new HttpException(result, response.status);
    return result;
  }
  @Get() list(@Req() request: IdentityRequest) { return this.proxy(request); }
  @Post('authorize') authorize(@Req() request: IdentityRequest) { return this.proxy(request, '/authorize', 'POST', {}); }
  @Post('callback') complete(@Req() request: IdentityRequest, @Body() body: unknown) { return this.proxy(request, '/callback', 'POST', body); }
  @Post(':id/reconnect') reconnect(@Req() request: IdentityRequest, @Param('id') id: string, @Body() body?: { provider?: string }) {
    return this.proxy(request, `/${encodeURIComponent(id)}/reconnect`, 'POST', { provider: body?.provider === 'discovery' ? 'discovery' : 'instagram' });
  }
  @Delete(':id/monitoring') disconnectMonitoring(@Req() request: IdentityRequest, @Param('id') id: string) {
    return this.proxy(request, `/${encodeURIComponent(id)}/monitoring`, 'DELETE');
  }
  @Delete(':id') disconnect(@Req() request: IdentityRequest, @Param('id') id: string) {
    return this.proxy(request, `/${encodeURIComponent(id)}`, 'DELETE');
  }
}
