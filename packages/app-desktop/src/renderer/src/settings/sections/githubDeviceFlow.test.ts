import { describe, expect, it, vi } from "vitest";
import { createGithubDeviceFlow } from "./githubDeviceFlow.js";

const start = { deviceCode: "d", userCode: "ABCD-1234", verificationUri: "https://github.com/login/device", expiresIn: 900, interval: 5 };

function setup(polls: unknown[]) {
  let time = 0;
  const flow = createGithubDeviceFlow({ now: () => time, sleep: async (ms) => void (time += ms) });
  const call = vi.fn(async (method: string) => (method === "connectors.github.start" ? start : polls.shift() ?? { status: "pending" }));
  return { flow, call: call as unknown as Parameters<typeof flow.start>[0], spy: call };
}

describe("createGithubDeviceFlow", () => {
  it("keeps waiting with nobody watching, until GitHub says yes", async () => {
    const { flow, call } = setup([{ status: "pending" }, { status: "authorized", login: "x" }]);
    const open = vi.fn();
    const off = flow.subscribe(() => {});
    const running = flow.start(call, open);
    off(); // the settings section went away
    await running;
    expect(open).toHaveBeenCalledWith(start.verificationUri);
    expect(flow.get()).toEqual({ phase: "connected" });
  });

  it("reports an error and an expired code", async () => {
    const denied = setup([{ status: "error", error: "access_denied" }]);
    await denied.flow.start(denied.call, () => {});
    expect(denied.flow.get()).toEqual({ phase: "failed", error: "access_denied" });
    const expired = setup([]);
    await expired.flow.start(expired.call, () => {});
    expect(expired.flow.get()).toEqual({ phase: "failed", error: null });
  });

  it("stops polling when cancelled and ignores a second start while waiting", async () => {
    const { flow, call, spy } = setup([]);
    const running = flow.start(call, () => {});
    await flow.start(call, () => {});
    await Promise.resolve();
    flow.cancel();
    await running;
    expect(flow.get()).toEqual({ phase: "idle" });
    expect(spy.mock.calls.filter(([m]) => m === "connectors.github.start")).toHaveLength(1);
    expect(spy.mock.calls.filter(([m]) => m === "connectors.github.poll").length).toBeLessThanOrEqual(1);
  });
});
