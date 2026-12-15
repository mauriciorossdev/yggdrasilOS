import { describe, expect, it } from "vitest";
import { flowHandles } from "../../../../../tool-agents/src/flow.js";
import { nodeHandles } from "./yggdrasilTeam.js";

// The chat delegates by the gateway's handles and terminal panes are named by these: they must agree.
describe("node handles", () => {
  it("are the same on both sides for yggdrasil nodes", () => {
    const nodes = ["QA", "Arquitécto", "qa", "  "].map((name, i) => ({ id: String(i), name, position: { x: 0, y: 0 }, harness: { type: "yggdrasil" as const, agentId: "" } }));
    nodes.unshift({ id: "c", name: "QA", position: { x: 0, y: 0 }, harness: { type: "claude" as never, agentId: "" } });
    const gateway = flowHandles(nodes);
    for (const [id, handle] of nodeHandles(nodes)) expect(gateway.get(id)).toBe(handle);
  });
});
