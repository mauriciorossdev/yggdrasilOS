import { describe, expect, it, vi } from "vitest";
import { createGoogleConsentFlow, type ConsentBridge } from "./googleConsentFlow.js";

function setup(complete: () => Promise<unknown> = async () => ({})) {
  let deliver: Parameters<ConsentBridge["onGoogleCallback"]>[0] = () => {};
  const bridge: ConsentBridge = {
    googleRedirectUri: async () => "http://127.0.0.1:1/oauth/google/callback",
    googleListen: vi.fn(async () => {}),
    googleCancel: vi.fn(async () => {}),
    onGoogleCallback: (handler) => {
      deliver = handler;
      return () => (deliver = () => {});
    },
  };
  const call = vi.fn(async (method: string) =>
    method === "connectors.google.authUrl" ? { authUrl: "https://accounts.google.test/auth", state: "st" } : complete(),
  );
  const flow = createGoogleConsentFlow();
  const open = vi.fn();
  return { flow, bridge, open, spy: call, start: () => flow.start(call as never, bridge, open), send: (c: Parameters<typeof deliver>[0]) => deliver(c) };
}

describe("createGoogleConsentFlow", () => {
  it("asks for the loopback address, listens before opening the browser and finishes", async () => {
    const t = setup();
    await t.start();
    expect(t.spy).toHaveBeenCalledWith("connectors.google.authUrl", { redirectUri: "http://127.0.0.1:1/oauth/google/callback" });
    expect(t.bridge.googleListen).toHaveBeenCalledWith("st");
    expect(t.flow.get()).toEqual({ phase: "waiting" });
    t.send({ state: "someone else", code: "x" });
    expect(t.flow.get().phase).toBe("waiting");
    t.send({ state: "st", code: "abc" });
    await vi.waitFor(() => expect(t.flow.get()).toEqual({ phase: "connected" }));
    expect(t.spy).toHaveBeenCalledWith("connectors.google.completeAuth", { code: "abc", state: "st" });
  });

  it("reports a refusal, a failed exchange and a busy port", async () => {
    const refused = setup();
    await refused.start();
    refused.send({ state: "st", error: "access_denied" });
    expect(refused.flow.get()).toEqual({ phase: "failed", error: "access_denied" });

    const broken = setup(async () => Promise.reject(new Error("invalid_grant")));
    await broken.start();
    broken.send({ state: "st", code: "abc" });
    await vi.waitFor(() => expect(broken.flow.get()).toEqual({ phase: "failed", error: "invalid_grant" }));

    const busy = setup();
    busy.bridge.googleListen = async () => Promise.reject(new Error("EADDRINUSE"));
    await busy.start();
    expect(busy.flow.get()).toEqual({ phase: "failed", error: "EADDRINUSE" });
    expect(busy.open).not.toHaveBeenCalled();
  });
});
