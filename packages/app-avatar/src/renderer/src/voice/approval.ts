/**
 * The spoken side of tool approvals. Everything said comes from the call's real arguments, never
 * from model text, and only an unmistakable yes approves.
 */
export type VoiceLanguage = "es" | "en";

export type ApprovalRequest = {
  requestId: string;
  toolName: string;
  args: Record<string, unknown>;
  riskLevel?: "destructive" | "moderate" | "safe";
  deletesFiles?: boolean;
};

export type ApprovalAnswer = "yes" | "no" | "unclear";

const MAX_SPOKEN = 400;
const EDGE = 180;

const TEXT = {
  es: {
    command: "Quiere ejecutar el comando",
    write: "Quiere escribir el archivo",
    tool: "Quiere usar la herramienta",
    with: "con",
    agent: "El agente",
    deletes: "Atención: esto borra o reemplaza archivos.",
    long: (n: number) => `Es largo, ${n} caracteres; no lo leo entero. Está completo en pantalla.`,
    ends: "y termina en",
    ask: "Di «confirmo» o «cancela».",
    again: "No te entendí. Di «confirmo» o «cancela».",
    approved: "Aprobado.",
    denied: "Cancelado.",
    timeout: "No escuché respuesta, así que lo cancelo.",
  },
  en: {
    command: "It wants to run the command",
    write: "It wants to write the file",
    tool: "It wants to use the tool",
    with: "with",
    agent: "The agent",
    deletes: "Careful: this deletes or replaces files.",
    long: (n: number) => `It is long, ${n} characters, so I won't read all of it. The screen has it in full.`,
    ends: "and ends with",
    ask: "Say “confirm” or “cancel”.",
    again: "I didn't get that. Say “confirm” or “cancel”.",
    approved: "Approved.",
    denied: "Cancelled.",
    timeout: "I heard no answer, so I'm cancelling it.",
  },
};

export function approvalPhrases(language: VoiceLanguage) {
  return TEXT[language];
}

/** A long value is read from both ends: what does the damage is often at the end. */
function spoken(value: string, language: VoiceLanguage): string {
  const flat = value.replace(/\s+/g, " ").trim();
  if (flat.length <= MAX_SPOKEN) return flat;
  const t = TEXT[language];
  return `${flat.slice(0, EDGE)}… ${t.ends} ${flat.slice(-EDGE)}. ${t.long(flat.length)}`;
}

export function describeApproval(request: ApprovalRequest, language: VoiceLanguage): string {
  const t = TEXT[language];
  // A delegated agent's request arrives as "agent · tool".
  const [agent, tool] = request.toolName.includes(" · ")
    ? (request.toolName.split(" · ", 2) as [string, string])
    : [null, request.toolName];
  const { command, path } = request.args;
  let what: string;
  if (tool === "run_command" && typeof command === "string") {
    what = `${t.command}: ${spoken(command, language)}`;
  } else if ((tool === "write_file" || tool === "fs_write_file") && typeof path === "string") {
    what = `${t.write}: ${spoken(path, language)}`;
  } else {
    const args = Object.entries(request.args)
      .map(([key, value]) => `${key} ${typeof value === "string" ? value : JSON.stringify(value)}`)
      .join(", ");
    what = `${t.tool} ${tool.replace(/[_.-]+/g, " ")}${args ? ` ${t.with}: ${spoken(args, language)}` : ""}`;
  }
  return [agent ? `${t.agent} ${agent}.` : "", `${what.replace(/\.$/, "")}.`, request.deletesFiles ? t.deletes : "", t.ask]
    .filter(Boolean)
    .join(" ");
}

export function normalizeSpeech(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9ñ\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// A lone "sí" is not here: speech-to-text hears one in noise, and mishears it.
const YES = new Set([
  "confirmo",
  // How Parakeet sometimes writes it.
  "confermo",
  "si confirmo",
  "lo confirmo",
  "confirmado",
  "si adelante",
  "si hazlo",
  "si procede",
  "si apruebo",
  "apruebo",
  "aprobado",
  "confirm",
  "i confirm",
  "confirmed",
  "yes confirm",
  "yes go ahead",
  "yes do it",
  "approve",
  "approved",
]);

const NO = /\b(no|cancel|cancela|cancelar|cancelado|detente|para|alto|deny|denegar|rechazo|stop)\b/;

export function parseApprovalAnswer(text: string): ApprovalAnswer {
  const heard = normalizeSpeech(text);
  if (NO.test(heard)) return "no";
  return YES.has(heard) ? "yes" : "unclear";
}
