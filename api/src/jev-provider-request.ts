import { providerSlot } from './jev-comment-cache';
import { logger } from './logging';

type ProviderAnswer = { model?: string; answers?: Record<string, { choice?: string }> };
const transient = new Set([429, 500, 502, 503, 504]);
export class ProviderFailure extends Error {
  constructor(readonly status: number, readonly retryAfter: number, readonly code?: string) { super(`JEV indisponível (HTTP ${status}).`); }
}

/** Three attempts at most; each attempt and its JSON body share the global slot. */
export const requestJev = async (key: string, evidence: unknown, questions: unknown,
  dependencies: { fetch?: typeof fetch; sleep?: (delay: number) => Promise<void>; attempts?: number } = {}): Promise<ProviderAnswer> => {
  const request = dependencies.fetch ?? fetch;
  const sleep = dependencies.sleep ?? (delay => new Promise(resolve => setTimeout(resolve, delay)));
  const stage = questions && typeof questions === 'object' && 'c0_topic' in questions && 'c0_sentiment' in questions ? 'classification'
    : questions && typeof questions === 'object' && 'c0_topic' in questions ? 'topics'
    : questions && typeof questions === 'object' && 'c0_sentiment' in questions ? 'core' : 'summary';
  const attempts = Math.max(1, Math.min(3, dependencies.attempts ?? 3));
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await providerSlot(async () => {
        const response = await request('https://api.typesafe.ai/v1/systemone', {
          method: 'POST', signal: AbortSignal.timeout(60000),
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: process.env.JEV_MODEL || 'jev-latest', state: JSON.stringify(evidence), questions }),
        });
        if (!response.ok) {
          const retryHeader = response.headers.get('retry-after');
          const retryAfter = retryHeader ? (/^\d+$/.test(retryHeader) ? Number(retryHeader) * 1000 : Date.parse(retryHeader) - Date.now()) : 0;
          let code: string | undefined;
          try { const error = await response.json() as { detail?: { error_type?: string } };
            if (/^[a-z_]{1,80}$/.test(error.detail?.error_type || '')) code = error.detail!.error_type;
          } catch { /* Error body is optional; never log evidence or credentials. */ }
          throw new ProviderFailure(response.status, Number.isFinite(retryAfter) ? Math.max(0, Math.min(5000, retryAfter)) : 0, code);
        }
        const data = await response.json() as ProviderAnswer;
        if (!data.answers) throw new Error('Resposta inválida do JEV.');
        logger().info({ event: 'jev_request_completed', stage, attempt: attempt + 1 }, 'jev_request_completed');
        return data;
      });
    } catch (error) {
      const retryable = error instanceof ProviderFailure ? transient.has(error.status)
        : error instanceof TypeError || (error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name));
      if (!retryable || attempt === attempts - 1) throw error;
      const delay = Math.max(500 * 2 ** attempt, error instanceof ProviderFailure ? error.retryAfter : 0);
      logger().warn({ event: 'jev_request_retry', stage, attempt: attempt + 2, delayMs: delay,
        status: error instanceof ProviderFailure ? error.status : 'network' }, 'jev_request_retry');
      await sleep(delay);
    }
  }
  throw new Error('JEV indisponível.');
};
