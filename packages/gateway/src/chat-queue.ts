/**
 * Messages a client leaves while a conversation is busy. They run one turn at a time, in order; until then
 * they can be edited or dropped, or pushed into the running turn ("send now"). Pausing holds them until
 * resumed. Kept in memory: a gateway restart empties it.
 */
import { randomUUID } from "node:crypto";
import type { SteeredMessage, TurnSteering } from "@yggdrasil/sdk";

export type QueuedMessage = {
  id: string;
  text: string;
  /** Attached files, already resolved to text: kept apart so editing doesn't touch them. */
  attachmentText?: string;
  createdAt: number;
};

/** What goes to the model. */
export function outgoingText(item: Pick<QueuedMessage, "text" | "attachmentText">): string {
  return item.attachmentText ? `${item.text}\n\nAttached:\n${item.attachmentText}` : item.text;
}

/** The inbox of one running turn. */
export function createSteering() {
  let listener: ((message: SteeredMessage) => boolean) | undefined;
  const steering: TurnSteering = {
    listen(next) {
      listener = next;
      return () => {
        if (listener === next) listener = undefined;
      };
    },
  };
  return {
    steering,
    push: (message: SteeredMessage) => listener?.(message) ?? false,
  };
}

export type TurnControl = {
  steering: TurnSteering;
  /** The conversation is free and the turn is about to begin. */
  onStart(): void;
};

export type ChatQueueDeps<Context> = {
  run(sessionKey: string, message: string, context: Context, turn: TurnControl): Promise<unknown>;
  emit(event: string, payload: Record<string, unknown>): void;
};

type Entry<Context> = QueuedMessage & { context: Context };

type Session<Context> = {
  waiting: Entry<Context>[];
  /** Pushed into the running turn and not yet read by the model. */
  steered: Set<Entry<Context>>;
  running: boolean;
  /** Nothing else starts on its own until resumed. Only holds while something waits. */
  paused: boolean;
  push?: (message: SteeredMessage) => boolean;
};

const publicItem = ({ id, text, attachmentText, createdAt }: QueuedMessage): QueuedMessage => ({
  id,
  text,
  ...(attachmentText ? { attachmentText } : {}),
  createdAt,
});

export class ChatQueue<Context> {
  private readonly sessions = new Map<string, Session<Context>>();

  constructor(private readonly deps: ChatQueueDeps<Context>) {}

  state(sessionKey: string): { sessionKey: string; items: QueuedMessage[]; running: boolean; paused: boolean } {
    const session = this.sessions.get(sessionKey);
    return {
      sessionKey,
      items: (session?.waiting ?? []).map(publicItem),
      running: session?.running ?? false,
      paused: session?.paused ?? false,
    };
  }

  add(sessionKey: string, input: { text: string; attachmentText?: string }, context: Context): QueuedMessage {
    let session = this.sessions.get(sessionKey);
    if (!session) {
      session = { waiting: [], steered: new Set(), running: false, paused: false };
      this.sessions.set(sessionKey, session);
    }
    const entry: Entry<Context> = { ...input, id: randomUUID(), createdAt: Date.now(), context };
    session.waiting.push(entry);
    if (session.running || session.paused) this.changed(sessionKey);
    else void this.drain(sessionKey, session);
    return publicItem(entry);
  }

  update(sessionKey: string, id: string, text: string): boolean {
    const item = this.sessions.get(sessionKey)?.waiting.find((e) => e.id === id);
    if (!item) return false;
    item.text = text;
    this.changed(sessionKey);
    return true;
  }

  remove(sessionKey: string, id: string): boolean {
    const session = this.sessions.get(sessionKey);
    const at = session?.waiting.findIndex((e) => e.id === id) ?? -1;
    if (at < 0) return false;
    session!.waiting.splice(at, 1);
    this.settle(sessionKey, session!);
    return true;
  }

  /** Holds what waits; the running turn goes on. False when there is nothing to hold. */
  pause(sessionKey: string): boolean {
    const session = this.sessions.get(sessionKey);
    if (!session?.waiting.length) return false;
    session.paused = true;
    this.changed(sessionKey);
    return true;
  }

  resume(sessionKey: string): void {
    const session = this.sessions.get(sessionKey);
    if (!session?.paused) return;
    session.paused = false;
    if (session.running) this.changed(sessionKey);
    else void this.drain(sessionKey, session);
  }

  /** Drops what is waiting (the conversation was deleted). */
  clear(sessionKey: string): void {
    const session = this.sessions.get(sessionKey);
    if (!session) return;
    session.waiting = [];
    session.steered.clear();
    this.settle(sessionKey, session);
  }

  /**
   * Hands the message to the running turn. When that engine can't take it (or nothing is running),
   * it goes to the front of the queue instead.
   */
  sendNow(sessionKey: string, id: string): { sent: boolean } {
    const session = this.sessions.get(sessionKey);
    const at = session?.waiting.findIndex((e) => e.id === id) ?? -1;
    if (at < 0) return { sent: false };
    const [entry] = session!.waiting.splice(at, 1) as [Entry<Context>];
    // Paused and idle: this one runs, the rest stay held.
    if (!session!.running) {
      void this.drain(sessionKey, session!, entry);
      return { sent: true };
    }

    const accepted = session!.push?.({
      text: outgoingText(entry),
      consumed: () => {
        if (!session!.steered.delete(entry)) return;
        this.deps.emit("chat.steered", { sessionKey, ...publicItem(entry) });
      },
    });
    if (accepted) session!.steered.add(entry);
    else session!.waiting.unshift(entry);
    this.changed(sessionKey);
    return { sent: !!accepted };
  }

  private changed(sessionKey: string): void {
    this.deps.emit("chat.queue.changed", this.state(sessionKey));
  }

  /** After the queue shrank: an empty one has nothing left to pause, and an idle empty one is forgotten. */
  private settle(sessionKey: string, session: Session<Context>): void {
    if (!session.waiting.length) session.paused = false;
    this.changed(sessionKey);
    if (!session.running && !session.waiting.length) this.sessions.delete(sessionKey);
  }

  private async drain(sessionKey: string, session: Session<Context>, first?: Entry<Context>): Promise<void> {
    session.running = true;
    const next = () => (session.paused ? undefined : session.waiting.shift());
    for (let entry = first ?? next(); entry; entry = next()) {
      const current = entry;
      const inbox = createSteering();
      session.push = inbox.push;
      this.changed(sessionKey);
      try {
        await this.deps.run(sessionKey, outgoingText(current), current.context, {
          steering: inbox.steering,
          onStart: () => this.deps.emit("chat.queue.dispatched", { sessionKey, ...publicItem(current) }),
        });
      } catch (error) {
        // No chat.final follows a turn that threw: this is how its client learns.
        this.deps.emit("chat.queue.failed", { sessionKey, message: error instanceof Error ? error.message : String(error) });
      }
      session.push = undefined;
      // The turn ended before the model read them: they go first.
      session.waiting.unshift(...session.steered);
      session.steered.clear();
    }
    session.running = false;
    this.settle(sessionKey, session);
  }
}
