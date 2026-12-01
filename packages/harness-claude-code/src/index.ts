import { definePlugin } from "@yggdrasil/sdk";
import { createClaudeCodeHarness } from "./harness.js";

export { createClaudeCodeHarness, AGENT_ENTRY, CLAUDE_CODE_ID, type ClaudeCodeOptions } from "./harness.js";
export type { AgentRun, AgentStatus, AgentStep } from "./agents.js";
export { TurnCollector, type EngineUsage } from "./stream.js";
export { claudeArgs, claudeEnv, safeModel } from "./claude.js";

const plugin = definePlugin({
  id: "harness-claude-code",
  name: "Claude Code engine",
  version: "0.1.0",
  register(api) {
    api.registerHarness(createClaudeCodeHarness());
  },
});

export default plugin;
