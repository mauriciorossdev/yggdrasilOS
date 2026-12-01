import { describe, expect, it } from "vitest";
import { mcpRisk } from "./client.js";

describe("mcpRisk", () => {
  it("follows what the server declares and assumes the worst when it says nothing", () => {
    expect(mcpRisk({ readOnlyHint: true })).toBe("safe");
    expect(mcpRisk({ destructiveHint: false })).toBe("moderate");
    expect(mcpRisk({ destructiveHint: true })).toBe("destructive");
    expect(mcpRisk({})).toBe("destructive");
    expect(mcpRisk(undefined)).toBe("destructive");
  });
});
