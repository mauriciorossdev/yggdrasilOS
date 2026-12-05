import { describe, expect, it, vi } from "vitest";
import { MAX_PENDING_PAIRS, PAIR_TTL_MS, PairRequests } from "./device-pairing.js";

describe("pairing requests", () => {
  it("only the socket that asked collects the key", async () => {
    const pairs = new PairRequests();
    const { requestId, code } = pairs.open("phone");
    expect(code).toMatch(/^\d{6}$/);
    expect(() => pairs.wait(requestId, "other")).toThrow(/no such request/);
    const waiting = pairs.wait(requestId, "phone");
    expect(pairs.complete(requestId, "k")).toBe(true);
    await expect(waiting).resolves.toEqual({ approved: true, key: "k" });
    expect(() => pairs.wait(requestId, "phone")).toThrow();
  });

  it("collects an answer given before waiting, and a rejection hands nothing", async () => {
    const pairs = new PairRequests();
    const { requestId } = pairs.open("phone");
    pairs.complete(requestId, undefined);
    await expect(pairs.wait(requestId, "phone")).resolves.toEqual({ approved: false });
  });

  it("says the key was not delivered once the phone is gone or the request expired", async () => {
    vi.useFakeTimers();
    try {
      const gone: string[] = [];
      const pairs = new PairRequests((id) => gone.push(id));
      const a = pairs.open("a");
      pairs.dropConnection("a");
      expect(pairs.complete(a.requestId, "k")).toBe(false);
      const b = pairs.open("b");
      const waiting = pairs.wait(b.requestId, "b");
      vi.advanceTimersByTime(PAIR_TTL_MS);
      await expect(waiting).resolves.toEqual({ approved: false });
      expect(pairs.complete(b.requestId, "k")).toBe(false);
      expect(gone).toEqual([a.requestId, b.requestId]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps one request per socket and a small total", () => {
    const pairs = new PairRequests();
    for (let i = 0; i < 10; i++) pairs.open("same");
    for (let i = 1; i < MAX_PENDING_PAIRS; i++) pairs.open(`c${i}`);
    expect(() => pairs.open("one-more")).toThrow(/too many/);
  });
});
