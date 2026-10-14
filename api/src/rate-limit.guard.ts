import { CanActivate, ExecutionContext, HttpException, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { RegistrationDatabaseService } from './registration-database.service';

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(private readonly store: RegistrationDatabaseService) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<{ socket: { remoteAddress?: string }; route?: { path: string } }>();
    if (['/health', '/metrics'].includes(request.route?.path || '')) return true;
    const limit = Number(process.env.API_RATE_LIMIT || 240);
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Invalid API_RATE_LIMIT');
    const bucket = Math.floor(Date.now() / 60_000), ip = request.socket.remoteAddress || 'unknown';
    const key = createHash('sha256').update(ip).digest('hex');
    const record = await this.store.database.collection<{ _id: string; count: number; expiresAt: Date }>('http_rate_limits')
      .findOneAndUpdate({ _id: `${key}:${bucket}` }, { $inc: { count: 1 },
        $setOnInsert: { expiresAt: new Date((bucket + 2) * 60_000) } }, { upsert: true, returnDocument: 'after' });
    if (!record || record.count > limit) {
      context.switchToHttp().getResponse<{ setHeader(name: string, value: string): void }>().setHeader('Retry-After', '60');
      throw new HttpException('Muitas requisições. Aguarde um minuto.', 429);
    }
    return true;
  }
}
