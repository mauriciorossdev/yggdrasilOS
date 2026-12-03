import { describe, expect, it } from "vitest";
import { headShort } from "./headShort.js";
import type { BranchInfo } from "./types.js";

const branch = (name: string, sha: string, extra: Partial<BranchInfo> = {}): BranchInfo => ({
  name, remote: false, current: false, ahead: 0, behind: 0, sha, subject: "", ...extra,
});

describe("headShort", () => {
  it("is the current branch's tip, not the newest commit anywhere", () => {
    const branches = [branch("main", "1111111aaaa"), branch("ygg/search-filters", "48852e7bbbb", { current: true }), branch("ygg/checkout", "ab2c658cccc")];
    expect(headShort(branches)).toBe("48852e7");
  });
  it("ignores a remote branch marked current and says nothing when detached", () => {
    expect(headShort([branch("origin/main", "2222222dddd", { remote: true, current: true })])).toBeUndefined();
    expect(headShort([branch("main", "1111111aaaa")])).toBeUndefined();
  });
});
