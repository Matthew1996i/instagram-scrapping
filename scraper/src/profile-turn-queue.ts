export type SessionPriority = 'metrics' | 'publication' | 'collection';
type Priority = SessionPriority;
type Task = { owner: string; priority: Priority; run: () => Promise<void> };

/** Serializes a login while giving each waiting profile one turn at a time. */
export class ProfileTurnQueue {
  private readonly waiting: Task[] = [];
  private lastOwner = '';
  private publicationTurns = 0;
  private drain: Promise<void> | null = null;

  add<T>(owner: string, priority: Priority, operation: () => Promise<T>): Promise<T> {
    const result = new Promise<T>((resolve, reject) => {
      this.waiting.push({ owner, priority, run: async () => {
        try { resolve(await operation()); } catch (error) { reject(error); }
      } });
    });
    if (!this.drain) this.startDrain();
    return result;
  }

  whenIdle(): Promise<void> { return this.drain ?? Promise.resolve(); }

  private startDrain(): void {
    this.drain = Promise.resolve().then(() => this.run()).finally(() => {
      this.drain = null;
      if (this.waiting.length) this.startDrain();
    });
  }

  private async run(): Promise<void> {
    while (this.waiting.length) {
      const priority = this.waiting.some(task => task.priority === 'metrics') ? 'metrics'
        : this.publicationTurns >= 2 && this.waiting.some(task => task.priority === 'collection') ? 'collection'
        : this.waiting.some(task => task.priority === 'publication') ? 'publication' : 'collection';
      const owners = [...new Set(this.waiting.filter(task => task.priority === priority).map(task => task.owner))].sort();
      const owner = owners.find(candidate => candidate > this.lastOwner) ?? owners[0];
      const index = this.waiting.findIndex(task => task.priority === priority && task.owner === owner);
      const [task] = this.waiting.splice(index, 1);
      this.lastOwner = owner;
      if (priority === 'publication') this.publicationTurns++;
      else if (priority === 'collection') this.publicationTurns = 0;
      await task.run();
    }
  }
}
