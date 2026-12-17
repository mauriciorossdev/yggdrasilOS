import { normalizeSpeech } from "./approval.js";

/** What the app does itself, without asking the model. */
export type VoiceCommand = "arrange";

const POLITE = "(?: por favor| please)?";

// The whole request, not a part of it: "ordena las ventanas de mi casa" is for the model.
const COMMANDS: Array<[VoiceCommand, RegExp]> = [
  ["arrange", new RegExp(`^(?:por favor |please )?(?:ordena|ordenar|acomoda|acomodar|organiza|organizar)(?: las)? ventanas${POLITE}$`)],
  ["arrange", new RegExp(`^(?:please )?(?:arrange|tidy|tidy up)(?: the)? windows${POLITE}$`)],
];

export function voiceCommand(request: string): VoiceCommand | null {
  const said = normalizeSpeech(request);
  return COMMANDS.find(([, pattern]) => pattern.test(said))?.[0] ?? null;
}
