import { describe, expect, it } from "vitest";
import type { ApprovalMode, ToolRiskLevel } from "@yggdrasil/tools-sdk";
import { approvalDecision } from "./tool-loop.js";

const LEVELS: ToolRiskLevel[] = ["safe", "moderate", "destructive"];

describe("approvalDecision", () => {
  const expected: Record<ApprovalMode, string[]> = {
    auto: ["run", "ask", "ask"], // shown as Manual
    "auto-safe": ["run", "run", "ask"], // shown as Auto
    plan: ["run", "auto-deny", "auto-deny"],
    restrict: ["ask", "ask", "ask"],
    yolo: ["run", "run", "run"],
  };

  for (const [mode, decisions] of Object.entries(expected)) {
    it(mode, () => {
      expect(LEVELS.map((level) => approvalDecision(mode as ApprovalMode, level))).toEqual(decisions);
    });
  }

  it("Auto also asks before tools that read private data", () => {
    expect(approvalDecision("auto-safe", "moderate", false, true)).toBe("ask");
    expect(approvalDecision("yolo", "moderate", false, true)).toBe("run");
  });

  it("plan still reads outside the project, and only reads", () => {
    expect(approvalDecision("plan", "moderate", true)).toBe("run");
    expect(approvalDecision("plan", "destructive", true)).toBe("auto-deny");
    expect(approvalDecision("auto", "moderate", true)).toBe("ask");
  });
});
