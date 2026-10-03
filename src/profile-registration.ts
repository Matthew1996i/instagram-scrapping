import { BadRequestException } from '@nestjs/common';
import { validateUsername } from './config';

export function profileRegistration(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BadRequestException('JSON object required');
  const data = value as Record<string, unknown>;
  if (data.source !== 'instagram') throw new BadRequestException('source must be instagram');
  if (typeof data.username !== 'string') throw new BadRequestException('username required');
  const username = validateUsername(data.username.trim().replace(/^@/, ''));
  if (data.enabled !== undefined && typeof data.enabled !== 'boolean')
    throw new BadRequestException('enabled must be a boolean');
  return { username, source: 'instagram' as const, enabled: data.enabled ?? true };
}
