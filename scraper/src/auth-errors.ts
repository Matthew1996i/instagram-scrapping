import { HttpException } from '@nestjs/common';
import type { ChallengeKind } from './challenge';

// Fixed codes only: never pass browser errors, URLs, credentials or response bodies to clients/logs.
export class AuthFailure extends Error {
  operation?: string;
  variables?: Record<string, unknown>;
  constructor(readonly code: string, readonly challenge?: ChallengeKind, readonly permanent = false, readonly retryAfterMs = 0) {
    super(code);
  }
}

export class SessionExpired extends Error {}

export function authException(code: string, challenge?: ChallengeKind, nextRetryAt?: string | null): HttpException {
  return new HttpException({
    code: challenge ? 'instagram_challenge_required' : 'instagram_authentication_failed',
    reason: code,
    ...(challenge ? { kind: challenge } : {}),
    nextRetryAt: nextRetryAt ?? null,
  }, challenge ? 409 : code === 'credentials_rejected' ? 401 : 503);
}
