// Lets `invoke_agent` (a tool plugin) hand a task to an agent that already has a terminal open, without the
// plugin knowing anything about gateways or connections. The gateway installs the hook when a TUI attaches;
// the tool asks it first and falls back to a hidden sub-conversation when it answers `undefined`.
//
// Kept on globalThis so a plugin loaded from another node_modules copy still sees the gateway's hook.

export type PaneDelegation = {
  /** Agent that should do the task. */
  agentId: string;
  message: string;
  /** Conversation of the agent asking. */
  fromSessionKey: string;
  /** Metadata of the asking turn: carries the chain of conversations that led here and the flow's edge map. */
  metadata?: Record<string, unknown>;
};

export type PaneDelegationResult = {
  reply: string;
  harnessId?: string;
  /** Set when the task was refused or failed; `reply` is then empty. */
  error?: string;
};

/** Answers `undefined` when no open terminal should take this task. */
export type PaneDelegate = (delegation: PaneDelegation) => Promise<PaneDelegationResult | undefined>;

const KEY = Symbol.for("yggdrasil.paneDelegate");
type Holder = { [KEY]?: PaneDelegate };

export function setPaneDelegate(delegate: PaneDelegate | undefined): void {
  (globalThis as Holder)[KEY] = delegate;
}

export function getPaneDelegate(): PaneDelegate | undefined {
  return (globalThis as Holder)[KEY];
}
