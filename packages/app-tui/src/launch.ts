import React from "react";
import { render } from "ink";
import { App } from "./components/App.js";
import type { ApprovalMode } from "./client/types.js";
import { bottomPadding } from "./render/bottomAnchor.js";

type LaunchOptions = {
  gatewayUrl: string;
  senderIdPrefix?: string;
  continueSession?: boolean;
  agentId?: string;
  sessionKey?: string;
  readOnly?: boolean;
  /** Approval mode to start in (the user can still cycle it with Shift+Tab). */
  initialMode?: ApprovalMode;
  /** Model id sent as the override on every chat.send, instead of the agent's own. */
  model?: string;
  /** Extra system context sent with every chat.send, after the agent's own system prompt. */
  system?: string;
  /** This terminal's node in an Agent Flow, so teammates can hand it tasks by that name. */
  node?: string;
  apiKey?: string;
};

export async function launchTui(options: LaunchOptions): Promise<(() => void) | undefined> {
  // Start with the input at the bottom of the pane instead of right under the shell prompt.
  if (process.stdout.isTTY && process.stdout.rows) process.stdout.write(bottomPadding(process.stdout.rows));

  const { waitUntilExit, unmount } = render(
    React.createElement(App, {
      gatewayUrl: options.gatewayUrl,
      senderIdPrefix: options.senderIdPrefix,
      continueSession: options.continueSession,
      initialAgentId: options.agentId,
      initialSessionKey: options.sessionKey,
      readOnly: options.readOnly,
      initialMode: options.initialMode,
      modelOverride: options.model,
      systemAppend: options.system,
      nodeHandle: options.node,
      apiKey: options.apiKey,
    }),
    // The normal terminal screen, not the alternate one: the conversation stays in the terminal's scrollback.
    { exitOnCtrlC: false },
  );

  await waitUntilExit();
  return unmount;
}
