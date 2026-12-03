import type { BranchInfo } from "./types.js";

/**
 * Short sha of what is checked out: the current branch's tip. The commit list shows every branch and worktree,
 * so its first entry is whatever is newest anywhere, not HEAD. Undefined when no branch is current (detached).
 */
export function headShort(branches: BranchInfo[]): string | undefined {
  return branches.find((b) => b.current && !b.remote)?.sha.slice(0, 7);
}
