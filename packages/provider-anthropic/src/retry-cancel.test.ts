// Against a real local server, so the retries and the abort are seen from the other end.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { chatComplete, chatCompleteStream } from "./client.js";

let server: Server | undefined;
afterEach(async () => {
  server?.closeAllConnections();
  await new Promise((r) => (server ? server.close(r) : r(undefined)));
  server = undefined;
});

async function listen(handle: (req: IncomingMessage, res: ServerResponse, n: number) => void): Promise<{ baseUrl: string; count: () => number }> {
  let count = 0;
  server = createServer((req, res) => {
    req.resume();
    handle(req, res, ++count);
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  return { baseUrl: `http://127.0.0.1:${(server!.address() as { port: number }).port}`, count: () => count };
}

const params = { model: "m", messages: [{ role: "user" as const, content: "hi" }] };
const answer = (res: ServerResponse) => {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ model: "m", content: [{ type: "text", text: "ok" }], stop_reason: "end_turn" }));
};
const fail = (res: ServerResponse, status: number, message: string) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: { message } }));
};
const quick = { baseDelayMs: 1, maxDelayMs: 2 };

describe("retries", () => {
  it("tries again after overloaded and rate-limit answers, saying so each time", async () => {
    const s = await listen((_req, res, n) => (n === 1 ? fail(res, 529, "Overloaded") : n === 2 ? fail(res, 429, "slow down") : answer(res)));
    const told: string[] = [];
    const result = await chatComplete({ baseUrl: s.baseUrl, apiKey: "k", retry: quick }, { ...params, onRetry: (i) => told.push(i.reason) });
    expect(result.text).toBe("ok");
    expect(told).toEqual(["HTTP 529", "HTTP 429"]);
  });

  it("doesn't retry a request that is wrong, and reports the server's reason", async () => {
    const s = await listen((_req, res) => fail(res, 400, "max_tokens is too large"));
    await expect(chatComplete({ baseUrl: s.baseUrl, apiKey: "k", retry: quick }, params)).rejects.toThrow(/max_tokens is too large/);
    expect(s.count()).toBe(1);
  });

  it("gives up after the configured retries", async () => {
    const s = await listen((_req, res) => fail(res, 529, "Overloaded"));
    await expect(chatComplete({ baseUrl: s.baseUrl, apiKey: "k", retry: { ...quick, maxRetries: 2 } }, params)).rejects.toThrow(/Overloaded/);
    expect(s.count()).toBe(3);
  });

  it("retries a stream that failed before starting", async () => {
    const s = await listen((_req, res, n) => {
      if (n === 1) return fail(res, 503, "unavailable");
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(`data: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "hola" } })}\n\n`);
    });
    const seen: string[] = [];
    await chatCompleteStream({ baseUrl: s.baseUrl, apiKey: "k", retry: quick }, params, (e) => e.type === "delta" && seen.push(e.text));
    expect(seen).toEqual(["hola"]);
    expect(s.count()).toBe(2);
  });
});

describe("cancelling", () => {
  const closed = (res: ServerResponse) => new Promise<void>((r) => res.once("close", () => r()));

  it("aborts a stream in progress, so the server sees it dropped", async () => {
    let dropped: Promise<void> | undefined;
    const s = await listen((_req, res) => {
      dropped = closed(res);
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "one" } })}\n\n`);
    });
    const abort = new AbortController();
    const run = chatCompleteStream({ baseUrl: s.baseUrl, apiKey: "k" }, { ...params, signal: abort.signal }, () => abort.abort());
    await expect(run).rejects.toThrow(/abort/i);
    await dropped;
  });

  it("stops waiting for a retry at once", async () => {
    const s = await listen((_req, res) => {
      res.writeHead(429, { "retry-after": "30" });
      res.end();
    });
    const abort = new AbortController();
    const started = Date.now();
    const run = chatComplete({ baseUrl: s.baseUrl, apiKey: "k" }, { ...params, signal: abort.signal, onRetry: () => abort.abort() });
    await expect(run).rejects.toThrow(/abort/i);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(s.count()).toBe(1);
  });
});
