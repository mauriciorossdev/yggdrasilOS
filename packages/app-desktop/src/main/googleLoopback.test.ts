import { afterEach, describe, expect, it, vi } from "vitest";
import { startGoogleLoopback, stopGoogleLoopback, googleRedirectUri } from "./googleLoopback.js";

afterEach(() => stopGoogleLoopback());

const get = (url: string) => fetch(url).then(async (r) => ({ status: r.status, text: await r.text() }));

describe("googleLoopback", () => {
  it("ignores other requests and delivers the expected callback once", async () => {
    const onCallback = vi.fn();
    const port = await startGoogleLoopback("st-1", onCallback, { port: 0 });
    const base = googleRedirectUri(port);
    expect((await get(`${base}?state=other&code=x`)).status).toBe(404);
    expect((await get(`http://127.0.0.1:${port}/`)).status).toBe(404);
    expect(onCallback).not.toHaveBeenCalled();
    expect((await get(`${base}?state=st-1&code=abc`)).status).toBe(200);
    expect(onCallback).toHaveBeenCalledWith({ state: "st-1", code: "abc", error: undefined });
    await expect(get(`${base}?state=st-1&code=abc`)).rejects.toThrow();
  });

  it("passes a refusal on", async () => {
    const onCallback = vi.fn();
    const port = await startGoogleLoopback("st-2", onCallback, { port: 0 });
    await get(`${googleRedirectUri(port)}?state=st-2&error=access_denied`);
    expect(onCallback).toHaveBeenCalledWith({ state: "st-2", code: undefined, error: "access_denied" });
  });
});
