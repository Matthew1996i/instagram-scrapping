/** Serializes work for the same entity while unrelated entities can advance. */
export class KeyedTasks {
  private readonly tails = new Map<string, Promise<void>>();
  get busy(): boolean { return this.tails.size > 0; }

  run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const result = (this.tails.get(key) ?? Promise.resolve()).then(task);
    const tail = result.then(() => undefined, () => undefined);
    this.tails.set(key, tail);
    void tail.then(() => { if (this.tails.get(key) === tail) this.tails.delete(key); });
    return result;
  }

  idle(): Promise<void> { return Promise.all([...this.tails.values()]).then(() => undefined); }
}
