import { Controller, Get, HttpException, Req, ServiceUnavailableException, Sse } from '@nestjs/common';
import type { IdentityRequest } from './identity.guard';
import { MonitoringLiveService } from './monitoring-live.service';
@Controller()
export class MonitoringLiveController {
  constructor(private readonly live: MonitoringLiveService) {}
  @Get('monitoring/authorization')
  async authorization(@Req() request: IdentityRequest) {
    if (!process.env.OFFICIAL_SERVICE_KEY) return { authorized: false };
    const response = await fetch(`${process.env.OFFICIAL_SERVICE_URL || 'http://127.0.0.1:3006'}/monitoring-authorization`, {
      headers: { 'x-internal-key': process.env.OFFICIAL_SERVICE_KEY, authorization: request.headers.authorization!, 'x-workspace-id': request.identity.workspace.id },
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
    }).catch(() => { throw new ServiceUnavailableException('Não foi possível conferir a autorização de Monitoramento.'); });
    if (!response.ok) throw new HttpException('Não foi possível conferir a autorização de Monitoramento.', response.status);
    const result = await response.json() as { authorized?: boolean }; return { authorized: result.authorized === true };
  }
  @Sse('monitoring/live')
  stream(@Req() request: IdentityRequest) { return this.live.stream(request); }
}
