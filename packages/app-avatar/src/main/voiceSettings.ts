import { readSettingsFile, updateSettingsFile } from "./settingsFile.js";

/** How much runs without asking: the gateway's approval modes, from most to least careful. */
export type ApprovalLevel = "restrict" | "auto" | "auto-safe" | "yolo";

export type VoiceSettings = {
  /** Keep listening, and ask for approvals aloud. */
  handsFree: boolean;
  /** What a request must start with; empty takes everything heard as a request. */
  wakePhrase: string;
  /** Other ways the recognizer writes the wake phrase, learned in training. */
  wakeVariants: string[];
  /** Interface language; empty follows the computer. */
  language: "" | "en" | "es";
  /** Who the user is, told to the assistant: for writing to themselves and filling in forms. */
  userName: string;
  userEmail: string;
  /** The user's own instructions, added to the assistant's prompt. */
  instructions: string;
  /** Microphone to listen with; empty is the system's default. */
  micId: string;
  approvalLevel: ApprovalLevel;
};

export function defaultVoiceSettings(): VoiceSettings {
  return { handsFree: false, wakePhrase: "avatar", wakeVariants: [], micId: "", language: "", instructions: "", userName: "", userEmail: "", approvalLevel: "auto" };
}

export async function loadVoiceSettings(userDataDir: string): Promise<VoiceSettings> {
  const raw = await readSettingsFile(userDataDir);
  return { ...defaultVoiceSettings(), ...((raw as { voice?: Partial<VoiceSettings> }).voice ?? {}) };
}

export async function saveVoiceSettings(userDataDir: string, settings: VoiceSettings): Promise<void> {
  await updateSettingsFile(userDataDir, (existing) => ({ ...existing, voice: settings }));
}
