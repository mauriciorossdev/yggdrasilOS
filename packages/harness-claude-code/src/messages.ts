/** What the engine itself says, in the app's language (sent as metadata.uiLanguage). */
const en = {
  busy: "Claude Code is still working on the previous message. Wait for it or stop it first.",
  noFolder: "The Claude Code engine needs a project folder.",
  otherEngine: "This conversation started with another engine. Open a new chat to use Claude Code.",
  trustTitle: "Claude Code: trust this folder",
  trustWarning: "its own settings and hooks will run without asking",
  notTrusted: "Claude Code was not started: this folder isn't trusted.",
  stopped: "Stopped.",
  stoppedMark: "(stopped)",
  truncated: "(truncated)",
  noReply: "(no reply)",
  denied: "The user said no.",
  notApproved: "Not approved.",
  missing: "Claude Code isn't installed or isn't on PATH. Install it and run `claude` once to sign in.",
  exited: "Claude Code stopped unexpectedly",
};

export type Messages = typeof en;

const es: Messages = {
  busy: "Claude Code sigue trabajando en el mensaje anterior. Espera a que termine o detenlo.",
  noFolder: "El motor Claude Code necesita una carpeta de proyecto.",
  otherEngine: "Esta conversación empezó con otro motor. Abre un chat nuevo para usar Claude Code.",
  trustTitle: "Claude Code: confiar en esta carpeta",
  trustWarning: "sus ajustes y hooks se ejecutarán sin preguntar",
  notTrusted: "Claude Code no se inició: no confiaste en esta carpeta.",
  stopped: "Detenido.",
  stoppedMark: "(detenido)",
  truncated: "(recortado)",
  noReply: "(sin respuesta)",
  denied: "El usuario lo rechazó.",
  notApproved: "No aprobado.",
  missing: "Claude Code no está instalado o no está en el PATH. Instálalo y ejecuta `claude` una vez para iniciar sesión.",
  exited: "Claude Code se cerró de forma inesperada",
};

export const messagesFor = (language: unknown): Messages => (language === "es" ? es : en);
