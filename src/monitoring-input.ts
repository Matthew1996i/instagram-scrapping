import { BadRequestException } from '@nestjs/common';
import { validateUsername } from './config';
import { normalizeTerm } from './normalize-term';

export function monitoringInput(value: unknown, term = false) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BadRequestException('JSON object required');
  const data = value as Record<string, unknown>;
  if (data.enabled !== undefined && typeof data.enabled !== 'boolean') throw new BadRequestException('enabled must be a boolean');
  if (data.observeFollowers !== undefined && typeof data.observeFollowers !== 'boolean')
    throw new BadRequestException('observeFollowers must be a boolean');
  const enabled = data.enabled ?? true;
  if (term) {
    if (typeof data.term !== 'string' || data.term.trim().length < 2 || data.term.trim().length > 200 || /[\u0000-\u001f]/.test(data.term))
      throw new BadRequestException('term must have 2 to 200 characters');
    const interval = data.intervalSeconds ?? 3600; const limit = data.limit ?? 50;
    if (typeof interval !== 'number' || !Number.isSafeInteger(interval) || interval < 60 || interval > 2592000)
      throw new BadRequestException('Invalid intervalSeconds');
    if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 200)
      throw new BadRequestException('Invalid limit');
    const kind = data.kind ?? (data.term.trim().startsWith('#') ? 'hashtag' : 'keyword');
    if (kind !== 'keyword' && kind !== 'hashtag') throw new BadRequestException('kind must be keyword or hashtag');
    const termValue = kind === 'hashtag' ? `#${data.term.trim().replace(/^#/, '').toLowerCase()}` : data.term.trim();
    if (kind === 'hashtag' && !/^#[\p{L}\p{N}_]{1,199}$/u.test(termValue)) throw new BadRequestException('Invalid hashtag');
    return { term: termValue, normalized: normalizeTerm(termValue), kind, enabled, interval, limit };
  }
  const interval = data.intervalSeconds ?? 3600; const limit = data.limit ?? 50;
  if (typeof interval !== 'number' || !Number.isSafeInteger(interval) || interval < 60 || interval > 2592000)
    throw new BadRequestException('intervalSeconds must be between 60 and 2592000');
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 200)
    throw new BadRequestException('limit must be between 1 and 200');
  return { enabled, interval, limit, username: typeof data.username === 'string' ? validateUsername(data.username) : undefined,
    observeFollowers: data.observeFollowers as boolean | undefined };
}
