import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';

export type CaptureEvent = { id: string; kind: string; source: string; capturedAt: string; payload: unknown };

// Local durable outbox bridges capture -> PostgreSQL. Files are removed only after the DB commit.
export class CaptureJournal {
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private readonly directory: string, private readonly commit: (event: CaptureEvent) => Promise<void>) {}

  private exclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.tail.then(task);
    this.tail = run.catch(() => undefined);
    return run;
  }

  save(kind: string, source: string, payload: unknown): Promise<void> {
    return this.exclusive(() => this.saveOne(kind,source,payload));
  }

  private async saveOne(kind: string, source: string, payload: unknown): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const event: CaptureEvent = { id: randomUUID(), kind, source, capturedAt: new Date().toISOString(), payload };
    const file = join(this.directory, `${event.id}.json`);
    const temp = `${file}.tmp`;
    const handle = await open(temp, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify(event)); await handle.sync(); }
    finally { await handle.close(); }
    await rename(temp, file);
    const directory = await open(this.directory, 'r');
    try { await directory.sync(); } finally { await directory.close(); }
    await this.commit(event);
    await unlink(file).catch((error) => { if (error.code !== 'ENOENT') throw error; });
  }

  replay(): Promise<number> { return this.exclusive(() => this.replayPending()); }

  private async replayPending(): Promise<number> {
    await mkdir(this.directory, { recursive: true });
    let recovered = 0;
    for (const name of await readdir(this.directory)) {
      // A complete temporary file may remain after a crash between fsync and rename.
      if (!/^[0-9a-f-]{36}\.json(?:\.tmp)?$/.test(name)) continue;
      const file = join(this.directory, name);
      let event: CaptureEvent;
      try { event = JSON.parse(await readFile(file, 'utf8')); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT' || (name.endsWith('.tmp') && error instanceof SyntaxError)) continue;
        throw error;
      }
      await this.commit(event);
      await unlink(file).catch((error) => { if (error.code !== 'ENOENT') throw error; });
      recovered++;
    }
    return recovered;
  }
}
