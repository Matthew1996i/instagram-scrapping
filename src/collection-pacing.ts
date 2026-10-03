import type { Page } from 'playwright';

/** One shared clock for explicit navigations, scrolls and data requests. */
export class CollectionPacer {
  private nextAt = 0;
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private readonly intervalMs: number, private readonly now = Date.now,
    private readonly sleep = (ms: number) => new Promise<void>(done => setTimeout(done, ms))) {}

  wait(check: () => void = () => undefined, intervalMs = this.intervalMs): Promise<void> {
    const task = this.tail.then(async () => {
      check();
      const delay = this.nextAt - this.now();
      if (delay > 0) await this.sleep(delay);
      check();
      this.nextAt = this.now() + intervalMs;
    });
    this.tail = task.catch(() => undefined);
    return task;
  }
}

const pages = new WeakMap<Page, () => Promise<void>>();
export function bindPacing(page: Page, wait: () => Promise<void>) { pages.set(page, wait); }
export async function pace(page: Page) { await pages.get(page)?.(); }

export function retryAfterMs(value: string | null | undefined, now = Date.now()): number {
  if (!value?.trim()) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, Math.ceil(seconds * 1000));
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : 0;
}
