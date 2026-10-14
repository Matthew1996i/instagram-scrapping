import { AsyncLocalStorage } from 'node:async_hooks';
export const PUBLICATION_BATCH_SIZE = 20;
export const PUBLICATION_REQUEST_CONCURRENCY = 20;
type InheritContext = <T>(run: () => Promise<T>) => Promise<T>;
type BatchTask = (inherit?: InheritContext) => Promise<void>;

/** Run at most twenty publications per batch; rest ten seconds after the batch finishes. */
export class PublicationBatchQueue {
  private pending: Array<{ run: BatchTask; reject: (error: unknown) => void; priority: number }> = [];
  private running = false;
  private nextAt = 0;
  private timer?: NodeJS.Timeout;
  constructor(private readonly execute: (tasks: BatchTask[]) => Promise<unknown> =
    tasks => Promise.allSettled(tasks.map(task => task()))) {}
  run<T>(task: () => Promise<T>, priority = 0): Promise<T> {
    const context = AsyncLocalStorage.snapshot();
    let executed = false;
    const promise = new Promise<T>((resolve, reject) => {
      this.pending.push({ reject, priority, run: async inherit => {
        if (executed) return;
        executed = true;
        try { resolve(await context(() => inherit ? inherit(task) : task())); }
        catch (error) { reject(error); throw error; }
      } });
    });
    this.schedule();
    return promise;
  }
  private schedule(): void {
    if (this.running || this.timer || !this.pending.length) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.running = true;
      this.pending.sort((a, b) => a.priority - b.priority);
      const batch = this.pending.splice(0, PUBLICATION_BATCH_SIZE);
      void this.execute(batch.map(task => task.run)).catch(error => { for (const task of batch) task.reject(error); }).finally(() => {
        this.running = false;
        this.nextAt = Date.now() + 10000;
        this.schedule();
      });
    }, Math.max(200, this.nextAt - Date.now()));
  }
}
