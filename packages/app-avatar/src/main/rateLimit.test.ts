import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchPastRateLimit } from "./rateLimit.js";

const limited = (seconds: number) => new Response(JSON.stringify({ retry_after: seconds }), { status: 429 });

function answering(...responses: Response[]) {
  const fetch = vi.fn(async () => responses.shift()!);
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => vi.unstubAllGlobals());

describe("fetchPastRateLimit", () => {
  it("waits what the provider asks and tries again", async () => {
    const fetch = answering(limited(2), new Response("ok"));
    const waits: number[] = [];
    const res = await fetchPastRateLimit("u", {}, async (ms) => void waits.push(ms));
    expect(res.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(waits).toEqual([2500]);
  });

  it("gives up instead of holding a reply back too long", async () => {
    const fetch = answering(limited(60));
    expect((await fetchPastRateLimit("u", {}, async () => {})).status).toBe(429);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("stops after three attempts", async () => {
    const fetch = answering(limited(1), limited(1), limited(1));
    expect((await fetchPastRateLimit("u", {}, async () => {})).status).toBe(429);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});
