import { useCallback, useEffect, useReducer } from "react";
import type { useGateway } from "@yggdrasil/client-web";
import { chatReducer, getLanguage, historyMessages, initialChatState, onAgentsChanged, useChatEvents } from "@yggdrasil/ui-kit";
import { t as tStatic, type useI18n } from "../i18n/index.js";
import type { AgentInfo, ApprovalMode, ChatSendResult, EngineInfo, ProviderInfo, SessionInfo, SessionRecord } from "../types.js";
import type { useAttachments } from "./useAttachments.js";
import { usesClaudeUserSettings } from "./engineSettings.js";
import { saveApprovalMode, savedApprovalMode } from "./modeSettings.js";

const CHANNEL_ID = "desktop";
const ACCOUNT_ID = "default";
const MODE_ORDER: ApprovalMode[] = ["auto", "auto-safe", "plan", "restrict", "yolo"];
/** Conversations started in this app take its mode; those of a phone or a channel keep their own. */
const isOwnSession = (sessionKey: string) => sessionKey.startsWith(`${CHANNEL_ID}:`);

function newSessionKey(): string {
  return `${CHANNEL_ID}:${ACCOUNT_ID}:user-${crypto.randomUUID()}`;
}

type Params = {
  call: ReturnType<typeof useGateway>["call"];
  onEvent: ReturnType<typeof useGateway>["onEvent"];
  t: ReturnType<typeof useI18n>["t"];
  attachments: ReturnType<typeof useAttachments>;
};

/** The conversation: its state, sessions, sending, approval mode and approvals. */
export function useChatSession({ call, onEvent, t, attachments }: Params) {
  const { attachedFiles, setAttachedFiles, resolveAttachments } = attachments;
  const [state, dispatch] = useReducer(chatReducer, undefined, initialChatState);

  useChatEvents(onEvent, dispatch, state.sessionKey);

  const refreshSessions = useCallback(async () => {
    const res = await call<{ sessions: SessionInfo[] }>("sessions.list");
    dispatch({ type: "SET_SESSIONS", sessions: res.sessions ?? [] });
  }, [call]);

  useEffect(() => {
    (async () => {
      try {
        const [agentsRes, providersRes] = await Promise.all([
          call<{ agents: AgentInfo[]; defaultAgent: string; engines?: EngineInfo[] }>("agents.list"),
          call<{ providers: ProviderInfo[] }>("providers.list"),
          refreshSessions(),
        ]);
        dispatch({ type: "SET_AGENTS", agents: agentsRes.agents, defaultAgent: agentsRes.defaultAgent });
        dispatch({ type: "SET_PROVIDERS", providers: providersRes.providers ?? [] });
        dispatch({ type: "SET_ENGINES", engines: agentsRes.engines ?? [] });
        const sessionKey = newSessionKey();
        dispatch({ type: "SET_SESSION_KEY", sessionKey });
        dispatch({ type: "SET_MODE", mode: savedApprovalMode() });
      } catch (err) {
        dispatch({
          type: "ADD_SYSTEM_MESSAGE",
          text: tStatic("chat.view.failedLoad", { message: err instanceof Error ? err.message : String(err) }),
        });
      }
    })();
  }, [call, refreshSessions]);

  const send = useCallback(
    async (text: string) => {
      if (!state.sessionKey) return;
      dispatch({ type: "ADD_USER_MESSAGE", text });
      // The first message sent to an engine ties the conversation to it.
      if (state.engines.some((e) => e.id === state.activeAgentId)) dispatch({ type: "SET_SESSION_ENGINE", engine: state.activeAgentId });

      let outgoing = text;
      const pendingAttachments = attachedFiles;
      if (pendingAttachments.length > 0) {
        const attachmentText = await resolveAttachments(pendingAttachments);
        outgoing = `${text}\n\nAttached:\n${attachmentText}`;
        setAttachedFiles([]);
      }

      try {
        // The gateway forgets modes on restart: tell it what the selector shows before anything runs.
        if (isOwnSession(state.sessionKey)) await call("tools.setApprovalMode", { sessionKey: state.sessionKey, mode: state.mode });
        await call<ChatSendResult>(
          "chat.send",
          {
            message: outgoing,
            sessionKey: state.sessionKey,
            agentId: state.activeAgentId ?? undefined,
            provider: state.modelOverride?.provider,
            model: state.modelOverride?.model,
            // Engines word their own messages in the app's language.
            metadata: { uiLanguage: getLanguage(), claudeUserSettings: usesClaudeUserSettings() },
            channelId: CHANNEL_ID,
            accountId: ACCOUNT_ID,
            senderId: "user",
          },
          // Generous timeout for the RPC ack itself — local models (Ollama)
          // can legitimately take a while, especially on a cold load. This
          // only bounds how long we wait for the request/response round
          // trip; the actual reply always arrives via the persistent
          // chat.delta/chat.final event subscription regardless of whether
          // this call resolves, times out, or the window is later reopened.
          { timeoutMs: 180_000 },
        );
        await refreshSessions();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        // A timed-out ack isn't a failed turn — the gateway is still working
        // and chat.final will still land via the event listener. Don't
        // alarm the user with an "Error:" message for something that's
        // actually still in flight.
        if (message.startsWith("Timeout:")) {
          await refreshSessions();
        } else {
          dispatch({ type: "ADD_SYSTEM_MESSAGE", text: t("chat.view.error", { message }) });
        }
      }
    },
    [call, t, state.sessionKey, state.mode, state.activeAgentId, state.engines, state.modelOverride, refreshSessions, attachedFiles, resolveAttachments],
  );

  const setMode = useCallback(
    (next: ApprovalMode) => {
      if (!state.sessionKey) return;
      dispatch({ type: "SET_MODE", mode: next });
      saveApprovalMode(next);
      void call("tools.setApprovalMode", { sessionKey: state.sessionKey, mode: next }).catch((err) => {
        dispatch({
          type: "ADD_SYSTEM_MESSAGE",
          text: t("chat.view.failedMode", { message: err instanceof Error ? err.message : String(err) }),
        });
      });
    },
    [call, t, state.sessionKey],
  );

  const cycleMode = useCallback(() => {
    const next = MODE_ORDER[(MODE_ORDER.indexOf(state.mode) + 1) % MODE_ORDER.length]!;
    setMode(next);
  }, [state.mode, setMode]);

  const respondApproval = useCallback(
    (requestId: string, approved: boolean, trustDeviceId?: string) => {
      void call("tools.approve", { requestId, approved });
      // Fired alongside, not instead of, the approve/deny above — trusting
      // a device only ever accompanies an explicit Approve click (see
      // ApprovalBar's checkbox), never replaces answering this specific
      // request.
      if (trustDeviceId) void call("devices.trust.set", { deviceId: trustDeviceId, trusted: true });
    },
    [call],
  );

  const selectSession = useCallback(
    async (sessionKey: string) => {
      const res = await call<{ session: SessionRecord | null; engine?: string }>("sessions.get", { sessionKey });
      if (!res.session) return;
      dispatch({
        type: "LOAD_SESSION",
        sessionKey,
        messages: historyMessages(res.session.messages),
      });
      if (res.engine) {
        dispatch({ type: "SET_SESSION_ENGINE", engine: res.engine });
      } else if (res.session.messages.length > 0 && state.engines.some((e) => e.id === state.activeAgentId) && state.defaultAgent) {
        // A conversation started with an agent: an engine can't take it over.
        dispatch({ type: "SET_ACTIVE_AGENT", agentId: state.defaultAgent });
      }
      try {
        const mode = isOwnSession(sessionKey)
          ? savedApprovalMode()
          : (await call<{ mode: ApprovalMode }>("tools.approvalMode", { sessionKey })).mode;
        dispatch({ type: "SET_MODE", mode });
      } catch {
        // non-fatal — keep whatever mode was already shown
      }
    },
    [call, state.engines, state.activeAgentId, state.defaultAgent],
  );

  const newChat = useCallback(() => {
    dispatch({ type: "LOAD_SESSION", sessionKey: newSessionKey(), messages: [] });
    dispatch({ type: "SET_MODE", mode: savedApprovalMode() });
  }, []);

  const renameSession = useCallback(
    async (sessionKey: string, title: string) => {
      try {
        await call("sessions.patch", { sessionKey, title });
        await refreshSessions();
      } catch (err) {
        dispatch({
          type: "ADD_SYSTEM_MESSAGE",
          text: t("chat.view.renameFailed", { message: err instanceof Error ? err.message : String(err) }),
        });
      }
    },
    [call, t, refreshSessions],
  );

  const deleteSession = useCallback(
    async (sessionKey: string) => {
      try {
        await call("sessions.reset", { sessionKey });
        await refreshSessions();
        if (sessionKey === state.sessionKey) newChat();
      } catch (err) {
        dispatch({
          type: "ADD_SYSTEM_MESSAGE",
          text: t("chat.view.deleteFailed", { message: err instanceof Error ? err.message : String(err) }),
        });
      }
    },
    [call, t, refreshSessions, state.sessionKey, newChat],
  );

  const handleAgentsCreated = useCallback(
    (agents: AgentInfo[], newAgentId: string) => {
      dispatch({ type: "SET_AGENTS", agents, defaultAgent: state.defaultAgent ?? newAgentId });
      dispatch({ type: "SET_ACTIVE_AGENT", agentId: newAgentId });
    },
    [state.defaultAgent],
  );

  const handleAgentDeleted = useCallback(
    (agents: AgentInfo[], deletedId: string) => {
      const fallbackId = agents[0]?.id ?? "";
      const nextDefault = state.defaultAgent && state.defaultAgent !== deletedId ? state.defaultAgent : fallbackId;
      dispatch({ type: "SET_AGENTS", agents, defaultAgent: nextDefault });
      if (state.activeAgentId === deletedId) {
        dispatch({ type: "SET_ACTIVE_AGENT", agentId: fallbackId });
      }
    },
    [state.defaultAgent, state.activeAgentId],
  );

  // Agents are edited in Settings → Agents, which may have been opened from elsewhere (title bar, Home).
  useEffect(
    () =>
      onAgentsChanged((change) =>
        change.kind === "saved"
          ? handleAgentsCreated(change.agents, change.agentId)
          : handleAgentDeleted(change.agents, change.agentId),
      ),
    [handleAgentsCreated, handleAgentDeleted],
  );

  return {
    state,
    dispatch,
    send,
    setMode,
    cycleMode,
    respondApproval,
    selectSession,
    newChat,
    renameSession,
    deleteSession,
  };
}
