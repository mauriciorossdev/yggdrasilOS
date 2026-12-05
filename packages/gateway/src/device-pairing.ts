import { randomInt, randomUUID } from "node:crypto";

/**
 * A phone already connected (with the shared key) asks for a key of its own; a person at the desktop
 * compares a short code and answers. In memory only: a request lives as long as its socket, at most
 * PAIR_TTL_MS, and only the socket that asked can collect the key.
 */
export const PAIR_TTL_MS = 2 * 60_000;
export const MAX_PENDING_PAIRS = 3;

export type PairResult = { approved: boolean; key?: string; desktopId?: string };
type Pending = { connectionId: string; result: Promise<PairResult>; settle: (r: PairResult) => void };

export class PairRequests {
  private readonly pending = new Map<string, Pending>();

  constructor(private readonly onGone: (requestId: string) => void = () => {}) {}

  open(connectionId: string): { requestId: string; code: string } {
    // One per socket: asking again replaces the previous one.
    this.dropConnection(connectionId);
    if (this.pending.size >= MAX_PENDING_PAIRS) throw new Error("devices.pair.request: too many pending requests");
    const requestId = randomUUID();
    let resolve!: (r: PairResult) => void;
    const result = new Promise<PairResult>((r) => (resolve = r));
    const timer = setTimeout(() => this.finish(requestId, { approved: false }), PAIR_TTL_MS);
    timer.unref?.();
    this.pending.set(requestId, {
      connectionId,
      result,
      settle: (r) => {
        clearTimeout(timer);
        resolve(r);
      },
    });
    return { requestId, code: String(randomInt(0, 1_000_000)).padStart(6, "0") };
  }

  wait(requestId: string, connectionId: string): Promise<PairResult> {
    const p = this.pending.get(requestId);
    if (!p || p.connectionId !== connectionId) throw new Error("devices.pair.wait: no such request");
    return p.result.then((r) => {
      this.pending.delete(requestId);
      return r;
    });
  }

  /** Who asked, while the request is alive. */
  connectionOf(requestId: string): string | undefined {
    return this.pending.get(requestId)?.connectionId;
  }

  /** The desktop's answer. False if the request is gone, so the issued key can be thrown away. */
  complete(requestId: string, key: string | undefined, desktopId?: string): boolean {
    const p = this.pending.get(requestId);
    if (!p) return false;
    p.settle(key ? { approved: true, key, ...(desktopId ? { desktopId } : {}) } : { approved: false });
    return true;
  }

  dropConnection(connectionId: string): void {
    for (const [id, p] of this.pending) if (p.connectionId === connectionId) this.finish(id, { approved: false });
  }

  private finish(requestId: string, result: PairResult): void {
    const p = this.pending.get(requestId);
    if (!p) return;
    this.pending.delete(requestId);
    p.settle(result);
    this.onGone(requestId);
  }
}
