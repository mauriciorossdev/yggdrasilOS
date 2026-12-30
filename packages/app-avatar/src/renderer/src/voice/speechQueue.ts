export type QueueOptions = {
  /** An announcement: a newer one replaces it if it hasn't started yet. */
  droppable?: boolean;
  /** Checked just before playing: false skips what is no longer worth saying. */
  wanted?: () => boolean;
};

type Item = QueueOptions & { say: () => Promise<void>; done: () => void };

/** Says one thing at a time, in order, so a quick answer doesn't cut the notice before it. */
export class SpeechQueue {
  private waiting: Item[] = [];
  private busy = false;

  /** Resolves once the words have played, or were dropped. */
  add(say: () => Promise<void>, options: QueueOptions = {}): Promise<void> {
    if (options.droppable) this.drop((item) => item.droppable === true);
    return new Promise((done) => {
      this.waiting.push({ ...options, say, done });
      void this.drain();
    });
  }

  /**
   * Forgets what is waiting; whoever stops the current words does that apart. Items with
   * `wanted` stay: they expire on their own, and a question dropped unheard would still
   * be taken as asked.
   */
  clear(): void {
    this.drop((item) => !item.wanted);
  }

  private drop(which: (item: Item) => boolean): void {
    const dropped = this.waiting.filter(which);
    this.waiting = this.waiting.filter((item) => !which(item));
    for (const item of dropped) item.done();
  }

  private async drain(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    for (let item = this.waiting.shift(); item; item = this.waiting.shift()) {
      if (item.wanted?.() !== false) await item.say().catch(() => undefined);
      item.done();
    }
    this.busy = false;
  }
}
