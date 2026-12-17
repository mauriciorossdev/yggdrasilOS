import type { ConfigPatchResult, ConfigShape, VoiceSettings } from "../types.js";
import { buildProvidersPatch } from "./sections/ProvidersSection.js";
import { CLAUDE_AGENT_ID, OWN_AGENT_ID } from "./sections/AgentSection.js";

type Call = <T>(method: string, params?: Record<string, unknown>) => Promise<T>;

/** Saves who the assistant is and what runs it. Shared by Settings and the setup wizard. */
export async function applyAgent(
  call: Call,
  voice: VoiceSettings,
  config: ConfigShape,
  apiKeyEdits: Record<string, string>,
  extra: Record<string, unknown> = {},
): Promise<void> {
  // Saved first: the prompt is built from what is on disk.
  await window.yggdrasil.voice.saveSettings(voice);
  const systemPrompt = await window.yggdrasil.agent.systemPrompt();
  const agents = config.agents?.map((a) => (a.id === OWN_AGENT_ID || a.id === CLAUDE_AGENT_ID ? { ...a, systemPrompt } : a));
  await call<ConfigPatchResult>("config.patch", {
    agents,
    defaultAgent: config.defaultAgent,
    providers: buildProvidersPatch(config, apiKeyEdits),
    ...extra,
  });
}
