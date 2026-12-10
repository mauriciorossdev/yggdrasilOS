import { randomUUID } from "node:crypto";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { Box, Text, useApp, useStdout } from "ink";
import { buildSessionKey } from "@yggdrasil/config";
import { theme } from "../render/theme.js";
import { ConnectionLostError, GatewayClient } from "../client/gateway-client.js";
import { friendlyError } from "../client/errors.js";
import { useReconnectRecovery } from "../hooks/useReconnectRecovery.js";
import type { AgentInfo, ApprovalMode, ConfigGetResult, ProviderInfo, SessionInfo } from "../client/types.js";
import { initialState, tuiReducer } from "../state/store.js";
import { useGatewayEvents } from "../hooks/useGatewayEvents.js";
import { useEventBar } from "../hooks/useEventBar.js";
import { EventBar } from "./EventBar.js";
import { useKeybinds } from "../hooks/useKeybinds.js";
import { toChatMessages } from "../state/sessionMessages.js";
import { Transcript } from "./Transcript.js";
import { LiveArea } from "./LiveArea.js";
import { InputBox } from "./InputBox.js";
import { StatusBar } from "./StatusBar.js";
import { ApprovalPrompt } from "./ApprovalPrompt.js";
import { CommandPalette, type Command } from "./CommandPalette.js";
import { ConfigMenu } from "./config/ConfigMenu.js";
import { SessionList } from "./SessionList.js";
import { buildPaletteCommands, runSlash, type CommandContext } from "../commands/index.js";
import { ToolsList } from "./ToolsList.js";
import { TurnsList } from "./TurnsList.js";
import { loadInputHistory, saveInputHistory } from "../state/inputHistoryStore.js";
import { AgentsList } from "./AgentsList.js";
import { AgentForm } from "./AgentForm.js";
import { useTerminalSize } from "../hooks/useTerminalSize.js";
import { bottomPadding, CHAT_FRAME_ROWS, EMPTY_FRAME_ROWS } from "../render/bottomAnchor.js";
import { setMarkdownWidth } from "../render/markdown.js";
import { SlashAutocomplete, getSlashSuggestions } from "./SlashAutocomplete.js";
import type { ChatMessage } from "../state/store.js";
import { runLocalCommand } from "../shell/run-local-command.js";

const MODE_ORDER: ApprovalMode[] = ["auto", "auto-safe", "plan", "restrict", "yolo"];

type Props = {
  gatewayUrl: string;
  senderIdPrefix?: string;
  continueSession?: boolean;
  initialAgentId?: string;
  /** Join this exact session instead of minting a fresh "tui:default:..." one — used by Agent Flow's "Run Flow" so the pane shows the live autonomous conversation. */
  initialSessionKey?: string;
  /** Autonomous run owns this session — block a human from sending a second, concurrent chat.send into it. */
  readOnly?: boolean;
  /** Approval mode to start the session in; applied on the gateway right after connecting. */
  initialMode?: ApprovalMode;
  /** Model id sent with every chat.send as the override for the agent's own. */
  modelOverride?: string;
  /** Extra system context sent with every chat.send, after the agent's own system prompt. */
  systemAppend?: string;
  /** This terminal's node in an Agent Flow, by which teammates address it (`yggdrasil tui --node`). */
  nodeHandle?: string;
  /** Gateway API key; falls back to YGGDRASIL_API_KEY. */
  apiKey?: string;
};

export function App({
  gatewayUrl,
  senderIdPrefix,
  continueSession,
  initialAgentId,
  initialSessionKey,
  readOnly,
  initialMode,
  modelOverride,
  systemAppend,
  nodeHandle,
  apiKey,
}: Props): React.ReactElement {
  const { exit } = useApp();
  const [state, dispatch] = useReducer(tuiReducer, undefined, initialState);
  const [currentInput, setCurrentInput] = useState("");
  const [slashIndex, setSlashIndex] = useState(0);
  const [skillCommands, setSkillCommands] = useState<Array<{ name: string; description: string; prompt: string }>>([]);
  const [configInitialView, setConfigInitialView] = useState<
    { view: "model"; providerId: string } | undefined
  >(undefined);
  const [showAgentForm, setShowAgentForm] = useState(false);
  // Set when the agent form edits an existing agent (full record from agents.get) instead of creating one.
  const [editingAgent, setEditingAgent] = useState<(AgentInfo & { scope: "local" | "global" }) | null>(null);
  const clientRef = useRef<GatewayClient | null>(null);

  if (!clientRef.current) {
    clientRef.current = new GatewayClient(gatewayUrl, { apiKey });
  }
  const client = clientRef.current;

  const termSize = useTerminalSize();
  setMarkdownWidth(termSize.columns - 4);

  const eventBar = useEventBar();
  useGatewayEvents(client, dispatch, state.sessionKey, eventBar.show);

  // Resizing wraps what is already on screen, so the terminal's rows no longer match what Ink thinks it drew and old
  // frames are left behind as stray lines. Wipe the screen on every size change, while the user is still dragging, and
  // print the conversation again at the new width, so the stray lines never show.
  const { write: writeToTerminal } = useStdout();
  const sizeKey = `${termSize.columns}x${termSize.rows}`;
  const lastSizeKey = useRef(sizeKey);
  const conversationEmpty = useRef(true);
  conversationEmpty.current = state.messages.length === 0;
  useLayoutEffect(() => {
    if (lastSizeKey.current === sizeKey) return;
    lastSizeKey.current = sizeKey;
    // Through Ink, so it forgets the frame it drew and paints the live area again on the cleared screen.
    // The input stays at the bottom of the pane, with the conversation growing up from it.
    const frameRows = conversationEmpty.current ? EMPTY_FRAME_ROWS : CHAT_FRAME_ROWS;
    writeToTerminal("\x1b[2J\x1b[3J\x1b[H" + bottomPadding(termSize.rows, frameRows));
    dispatch({ type: "REDRAW" });
  }, [sizeKey, writeToTerminal, termSize.rows]);

  // Tell the gateway which conversation and agent this terminal shows, so another agent can hand it a task and
  // the task appears here. Repeated whenever any of them changes or the socket comes back; a read-only mirror
  // never takes tasks. Older gateways do not know the method, which is fine.
  const attachedAgentId = state.activeAgentId ?? state.defaultAgent;
  useEffect(() => {
    if (readOnly || !state.connected || !state.sessionKey || !attachedAgentId) return;
    client
      .call("tui.attach", {
        sessionKey: state.sessionKey,
        agentId: attachedAgentId,
        ...(modelOverride ? { model: modelOverride } : {}),
        // So a task a teammate hands to this terminal runs with the same context as its own turns.
        ...(nodeHandle ? { nodeHandle } : {}),
        ...(systemAppend ? { systemAppend } : {}),
      })
      .catch(() => {});
  }, [client, readOnly, state.connected, state.sessionKey, attachedAgentId, modelOverride, nodeHandle, systemAppend]);
  useReconnectRecovery(client, dispatch, state.sessionKey, state.mode);

  const handleCycleMode = useCallback(() => {
    const next = MODE_ORDER[(MODE_ORDER.indexOf(state.mode) + 1) % MODE_ORDER.length]!;
    dispatch({ type: "SET_MODE", mode: next });
    if (state.sessionKey) {
      void client.call("tools.setApprovalMode", { sessionKey: state.sessionKey, mode: next }).catch((err) => {
        dispatch({
          type: "ADD_SYSTEM_MESSAGE",
          text: `Failed to change mode: ${err instanceof Error ? err.message : String(err)}`,
        });
      });
    }
  }, [client, state.mode, state.sessionKey]);

  const canCancel = !readOnly && (state.isTurnActive || state.isStreaming) && !state.isCancelling;
  const handleCancel = useCallback(() => {
    if (!state.sessionKey) return;
    dispatch({ type: "CANCEL_REQUESTED" });
    client.call<{ cancelled: boolean }>("chat.cancel", { sessionKey: state.sessionKey }).then(
      (res) => {
        // Nothing was running server-side (the turn finished a moment ago): don't stay stuck on "cancelling…".
        if (!res.cancelled) dispatch({ type: "CANCEL_SETTLED" });
      },
      (err) => {
        dispatch({
          type: "ADD_SYSTEM_MESSAGE",
          text: `Failed to cancel: ${err instanceof Error ? err.message : String(err)}`,
        });
      },
    );
  }, [client, state.sessionKey]);

  useKeybinds(
    dispatch,
    state.viewMode,
    () => {
      client.disconnect();
      exit();
    },
    handleCycleMode,
    handleCancel,
    canCancel,
  );

  useEffect(() => {
    let disposed = false;

    async function init(): Promise<void> {
      try {
        await client.connect();
        dispatch({ type: "SET_CONNECTED", connected: true });

        const prefix = senderIdPrefix ?? "local";
        let sessionKey: string | undefined;
        let resumedMessages: ChatMessage[] = [];

        if (initialSessionKey) {
          // Join a specific session (Agent Flow's "Run Flow") rather than
          // minting our own — hydrate whatever history already exists for
          // it (there may be none yet, if the pane connects before the
          // turn that owns this key has produced anything).
          sessionKey = initialSessionKey;
          const { session } = await client.call<{
            session: { messages: Array<{ role: string; content: string; timestamp?: number }> } | null;
          }>("sessions.get", { sessionKey });
          if (session) {
            resumedMessages = toChatMessages(session.messages);
          }
        } else if (continueSession) {
          const { sessions } = await client.call<{ sessions: SessionInfo[] }>("sessions.list");
          const match = sessions.find((s) => s.sessionKey.startsWith(`tui:default:${prefix}-`));
          if (match) {
            const { session } = await client.call<{
              session: { messages: Array<{ role: string; content: string; timestamp?: number }> } | null;
            }>("sessions.get", { sessionKey: match.sessionKey });
            if (session) {
              sessionKey = match.sessionKey;
              resumedMessages = toChatMessages(session.messages);
            }
          }
        }

        if (!sessionKey) {
          sessionKey = buildSessionKey("tui", "default", `${prefix}-${randomUUID()}`);
        }

        if (resumedMessages.length > 0) {
          dispatch({ type: "LOAD_SESSION", sessionKey, messages: resumedMessages });
        } else {
          dispatch({ type: "SET_SESSION_KEY", sessionKey });
        }

        try {
          if (initialMode) {
            await client.call("tools.setApprovalMode", { sessionKey, mode: initialMode });
            dispatch({ type: "SET_MODE", mode: initialMode });
          } else {
            const { mode } = await client.call<{ mode: ApprovalMode }>("tools.approvalMode", { sessionKey });
            dispatch({ type: "SET_MODE", mode });
          }
        } catch {
          // non-fatal — keep the local "auto" default
        }

        const [agentsResult, providersResult, configResult, skillCmdsResult] = await Promise.all([
          client.call<{ agents: AgentInfo[]; defaultAgent: string }>("agents.list"),
          client.call<{ providers: ProviderInfo[] }>("providers.list"),
          client.call<ConfigGetResult>("config.get"),
          client.call<{ commands: Array<{ name: string; description: string; prompt: string }> }>("skills.commands").catch(() => ({ commands: [] })),
        ]);

        if (disposed) return;

        dispatch({
          type: "SET_AGENTS",
          agents: agentsResult.agents,
          defaultAgent: agentsResult.defaultAgent,
        });
        if (initialAgentId && agentsResult.agents.some((a) => a.id === initialAgentId)) {
          dispatch({ type: "SET_ACTIVE_AGENT", agentId: initialAgentId });
        }
        dispatch({ type: "SET_PROVIDERS", providers: providersResult.providers });
        dispatch({
          type: "SET_CONFIG",
          config: configResult.config,
          configPath: configResult.configPath,
        });
        dispatch({ type: "SET_WORKSPACE", workspaceRoot: configResult.workspaceRoot });
        if (!disposed && skillCmdsResult.commands.length > 0) {
          setSkillCommands(skillCmdsResult.commands);
        }
      } catch (err) {
        if (!disposed) {
          dispatch({ type: "SET_CONNECTION_ERROR", error: friendlyError(err) });
        }
      }
    }

    void init();

    return () => {
      disposed = true;
      client.disconnect();
    };
  }, [client]);

  // Input history survives restarts: loaded once, then written back whenever it changes.
  const historyLoaded = useRef(false);
  useEffect(() => {
    let cancelled = false;
    void loadInputHistory().then((entries) => {
      if (cancelled) return;
      historyLoaded.current = true;
      dispatch({ type: "LOAD_INPUT_HISTORY", entries });
    });
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    if (historyLoaded.current) void saveInputHistory(state.inputHistory);
  }, [state.inputHistory]);

  const handleSendMessage = useCallback(
    async (text: string) => {
      if (text.startsWith("/")) {
        void runSlash(text, commandContextRef.current);
        return;
      }

      if (text.startsWith("!")) {
        handleShellCommand(text);
        return;
      }

      dispatch({ type: "ADD_USER_MESSAGE", text });
      dispatch({ type: "PUSH_INPUT_HISTORY", text });

      try {
        await client.call(
          "chat.send",
          {
            message: text,
            sessionKey: state.sessionKey,
            agentId: state.activeAgentId,
            channelId: "tui",
            ...(modelOverride ? { model: modelOverride } : {}),
            ...(systemAppend ? { systemAppend } : {}),
          },
          // Local/slow models can take minutes per turn — the RPC ack just
          // confirms the gateway accepted the message; the actual reply
          // arrives later via turn.start/turn.end + chat events regardless
          // of this promise, so give it plenty of room before giving up.
          10 * 60_000,
        );
      } catch (err) {
        if (err instanceof ConnectionLostError) {
          // The gateway may well still be working on the turn; the reconnect handler reloads the session.
          dispatch({ type: "ADD_SYSTEM_MESSAGE", text: "Connection lost while waiting for the reply — reconnecting…" });
          return;
        }
        dispatch({
          type: "ADD_SYSTEM_MESSAGE",
          text: `Failed to send message: ${friendlyError(err)}`,
        });
      }
    },
    [client, state.sessionKey, state.activeAgentId, modelOverride, systemAppend],
  );

  const renameSession = useCallback(
    async (sessionKey: string, title: string) => {
      try {
        await client.call("sessions.patch", { sessionKey, title });
        if (sessionKey === state.sessionKey) dispatch({ type: "SET_SESSION_TITLE", title });
        const { sessions } = await client.call<{ sessions: SessionInfo[] }>("sessions.list");
        dispatch({ type: "SET_SESSIONS", sessions });
        dispatch({ type: "ADD_SYSTEM_MESSAGE", text: `Session renamed to "${title}".` });
      } catch (err) {
        dispatch({ type: "ADD_SYSTEM_MESSAGE", text: `Rename failed: ${friendlyError(err)}` });
      }
    },
    [client, state.sessionKey],
  );

  const handleShellCommand = useCallback((text: string) => {
    dispatch({ type: "ADD_USER_MESSAGE", text });
    dispatch({ type: "PUSH_INPUT_HISTORY", text });

    const command = text.slice(1).trim();
    if (!command) {
      dispatch({ type: "ADD_SYSTEM_MESSAGE", text: "Usage: !<command>" });
      return;
    }

    void runLocalCommand(command, process.cwd())
      .then(({ stdout, stderr, exitCode, timedOut }) => {
        const parts = [stdout.trim(), stderr.trim()].filter(Boolean);
        if (timedOut) {
          parts.push("[timed out]");
        } else if (exitCode !== 0) {
          parts.push(`[exit ${exitCode ?? "?"}]`);
        }
        dispatch({
          type: "ADD_SYSTEM_MESSAGE",
          text: parts.length > 0 ? parts.join("\n") : "(no output)",
        });
      })
      .catch((err) => {
        dispatch({
          type: "ADD_SYSTEM_MESSAGE",
          text: `✗ Command failed: ${err instanceof Error ? err.message : String(err)}`,
        });
      });
  }, []);

  const handleApprovalResponse = useCallback(
    (requestId: string, approved: boolean) => {
      void client.call("tools.approve", { requestId, approved });
    },
    [client],
  );

  // Slash commands are plain functions over this context (see ../commands); the ref keeps
  // handlers that were created earlier pointed at the latest state.
  const commandContext: CommandContext = {
    client,
    state,
    dispatch,
    gatewayUrl,
    senderIdPrefix,
    cwd: process.cwd(),
    skills: skillCommands,
    exit: () => {
      client.disconnect();
      exit();
    },
    renameSession,
    showAgentForm: setShowAgentForm,
    openModelPicker: (providerId) => setConfigInitialView({ view: "model", providerId }),
    sendMessage: (text) => void handleSendMessage(text),
  };
  const commandContextRef = useRef(commandContext);
  commandContextRef.current = commandContext;

  const commands: Command[] = useMemo(
    () => buildPaletteCommands(commandContextRef.current),
    // The palette only needs rebuilding when what it lists changes; actions read the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.agents, skillCommands],
  );

  const slashSuggestions = useMemo(
    () => getSlashSuggestions(currentInput, commands),
    [currentInput, commands],
  );

  useEffect(() => {
    setSlashIndex(0);
  }, [currentInput]);

  const handleConfigChanged = useCallback(() => {
    void client.call<ConfigGetResult>("config.get").then((result) => {
      dispatch({ type: "SET_CONFIG", config: result.config, configPath: result.configPath });
    });
    void client
      .call<{ providers: ProviderInfo[] }>("providers.list")
      .then(({ providers }) => {
        dispatch({ type: "SET_PROVIDERS", providers });
      });
  }, [client]);

  // Always the first thing rendered, whatever is below it, so it is never mounted twice.
  const transcript = <Transcript messages={state.messages} epoch={state.transcriptEpoch} redraw={state.redrawCount} />;

  if (!state.connected) {
    return (
      <>
        {transcript}
        <Box flexDirection="column" paddingX={1} paddingY={1}>
          {state.connectionError ? (
            <Text color={theme.error ?? "red"}>
              Gateway error: {state.connectionError}{"\n"}
              <Text dimColor>Try: kill $(lsof -t -i:18789) then restart</Text>
            </Text>
          ) : (
            <Text color={theme.warning}>Connecting to gateway at {gatewayUrl}…</Text>
          )}
        </Box>
      </>
    );
  }

  return (
    <>
      {transcript}
      {/* Menus are clipped to the screen; the chat takes only what it needs. */}
      <Box flexDirection="column" width="100%" {...(state.viewMode === "chat" ? {} : { maxHeight: termSize.rows - 1, overflow: "hidden" as const })}>
      {state.viewMode === "command-palette" && (
        <Box justifyContent="center" paddingY={1}>
          <CommandPalette
            commands={commands}
            onClose={() => dispatch({ type: "POP_VIEW" })}
          />
        </Box>
      )}

      {state.viewMode === "config" && (
        <Box width="100%" paddingY={1}>
          <ConfigMenu
            client={client}
            providers={state.providers}
            config={state.config}
            agentId={state.activeAgentId ?? state.defaultAgent}
            initialView={configInitialView}
            onClose={() => {
              setConfigInitialView(undefined);
              dispatch({ type: "POP_VIEW" });
            }}
            onConfigChanged={handleConfigChanged}
            onNotice={(text) => dispatch({ type: "ADD_SYSTEM_MESSAGE", text })}
          />
        </Box>
      )}

      {state.viewMode === "sessions" && (
        <SessionList
          sessions={state.sessions}
          onSelect={(sessionKey) => {
            void client
              .call<{ session: { messages: Array<{ role: string; content: string; timestamp?: number }> } | null }>(
                "sessions.get",
                { sessionKey },
              )
              .then(({ session }) => {
                if (!session) return;
                const messages = toChatMessages(session.messages, "loaded");
                const title = state.sessions.find((s) => s.sessionKey === sessionKey)?.title ?? null;
                dispatch({ type: "LOAD_SESSION", sessionKey, messages, title });
                void client
                  .call<{ mode: ApprovalMode }>("tools.approvalMode", { sessionKey })
                  .then(({ mode }) => dispatch({ type: "SET_MODE", mode }))
                  .catch(() => {});
              });
          }}
          onRename={(sessionKey, title) => void renameSession(sessionKey, title)}
          onClose={() => dispatch({ type: "POP_VIEW" })}
        />
      )}

      {state.viewMode === "tools" && <ToolsList tools={state.tools} onClose={() => dispatch({ type: "POP_VIEW" })} />}

      {state.viewMode === "turns" && (
        <TurnsList turns={state.turns} currentSessionKey={state.sessionKey} onClose={() => dispatch({ type: "POP_VIEW" })} />
      )}

      {state.viewMode === "agents" && (
        <Box justifyContent="center" paddingY={1}>
          {showAgentForm ? (
            <AgentForm
              key={editingAgent ? `edit:${editingAgent.id}` : "new"}
              providers={state.providers}
              client={client}
              editing={editingAgent ?? undefined}
              onCreated={(msg) => {
                setShowAgentForm(false);
                setEditingAgent(null);
                dispatch({ type: "ADD_SYSTEM_MESSAGE", text: msg });
                void client
                  .call<{ agents: AgentInfo[]; defaultAgent: string }>("agents.list")
                  .then(({ agents, defaultAgent }) => dispatch({ type: "SET_AGENTS", agents, defaultAgent }));
              }}
              onBack={() => {
                setShowAgentForm(false);
                setEditingAgent(null);
              }}
            />
          ) : (
            <AgentsList
              agents={state.agents}
              activeAgentId={state.activeAgentId}
              onSelect={(agentId) => {
                dispatch({ type: "SET_ACTIVE_AGENT", agentId });
                dispatch({ type: "POP_VIEW" });
              }}
              onCreate={() => {
                setEditingAgent(null);
                setShowAgentForm(true);
              }}
              onEdit={(agent) => {
                // agents.list clips systemPrompt to 200 chars: load the full agent to edit.
                void client
                  .call<{ agent: AgentInfo & { scope: "local" | "global" } }>("agents.get", {
                    id: agent.id,
                    scope: agent.scope ?? "local",
                  })
                  .then(({ agent: full }) => {
                    setEditingAgent(full);
                    setShowAgentForm(true);
                  })
                  .catch((err: unknown) =>
                    dispatch({ type: "ADD_SYSTEM_MESSAGE", text: `✗ ${err instanceof Error ? err.message : String(err)}` }),
                  );
              }}
              onClose={() => dispatch({ type: "POP_VIEW" })}
            />
          )}
        </Box>
      )}

      {(state.viewMode === "chat" || state.viewMode === "command-palette") && (
        <>
          <LiveArea
            isEmpty={state.messages.length === 0}
            streamingText={state.streamingText}
            isStreaming={state.isStreaming}
            isTurnActive={state.isTurnActive}
            toolCalls={state.toolCalls}
            terminalRows={termSize.rows}
            terminalColumns={termSize.columns}
          />

          {state.pendingApproval && (
            <ApprovalPrompt
              approval={state.pendingApproval}
              onRespond={handleApprovalResponse}
            />
          )}

          <EventBar text={eventBar.text} />

          {slashSuggestions.length > 0 && (
            <SlashAutocomplete
              suggestions={slashSuggestions}
              selectedIndex={slashIndex}
            />
          )}

          <InputBox
            onSubmit={handleSendMessage}
            disabled={readOnly || !!state.pendingApproval || state.isTurnActive}
            placeholder={
              readOnly
                ? "Autonomous run in progress — view only"
                : state.isTurnActive
                  ? "Waiting for response…"
                  : "Type a message… (/ for commands)"
            }
            inputHistory={state.inputHistory}
            historyIndex={state.historyIndex}
            onHistoryChange={(index) => dispatch({ type: "SET_HISTORY_INDEX", index })}
            onInputChange={setCurrentInput}
            slashSuggestions={slashSuggestions}
            slashIndex={slashIndex}
            onSlashIndexChange={setSlashIndex}
          />
        </>
      )}

      <StatusBar state={state} modelOverride={modelOverride} />
      </Box>
    </>
  );
}
