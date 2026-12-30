import { applyLanguage, t, useI18n } from "../i18n/index.js";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { useGateway } from "@yggdrasil/client-web";
import { ApprovalBar, Button, MessageList } from "@yggdrasil/ui-kit";
import { Cog6ToothIcon, MicrophoneIcon, PauseIcon, PlayIcon, SignalIcon, Squares2X2Icon, StopIcon } from "@heroicons/react/20/solid";
import { TitleBar } from "../TitleBar.js";
import { chatReducer, initialChatState } from "./chatReducer.js";
import { useChatEvents } from "./useChatEvents.js";
import { AgentStatusBar } from "./AgentStatusBar.js";
import { deriveAgentStatus } from "./agentStatus.js";
import { fallbackReplyText, isJunkReply } from "./fallbackReply.js";
import { useRecorder } from "../mic/useRecorder.js";
import { useSpeaker } from "../voice/useSpeaker.js";
import { useHandsFree } from "../voice/useHandsFree.js";
import { ApprovalVoice } from "../voice/approvalVoice.js";
import type { VoiceLanguage } from "../voice/approval.js";
import { afterWakePhrase } from "../voice/wake.js";
import { voiceCommand } from "../voice/commands.js";
import { SettingsView } from "../settings/SettingsView.js";
import type { AgentInfo, ChatFinalPayload, ChatSegmentPayload, ProviderInfo } from "../types.js";
import type { SttSettings, VoiceSettings, WhisperSettings } from "../types.js";

const CHANNEL_ID = "avatar";
const ACCOUNT_ID = "default";
/** After the wake phrase alone, or after a reply, how long a request needs no wake phrase. */
const FOLLOW_UP_MS = 8_000;
/** Where the engine picked in the header used to be kept; now it is the config's default agent. */
const AGENT_STORAGE_KEY = "avatar.agent";

function newSessionKey(): string {
  return `${CHANNEL_ID}:${ACCOUNT_ID}:user-${crypto.randomUUID()}`;
}

export function ChatView() {
  const { call, onEvent } = useGateway();
  const [state, dispatch] = useReducer(chatReducer, undefined, initialChatState);
  const [showSettings, setShowSettings] = useState(false);
  const [textDraft, setTextDraft] = useState("");
  const [whisperSettings, setWhisperSettings] = useState<WhisperSettings | null>(null);
  const [sttSettings, setSttSettings] = useState<SttSettings | null>(null);
  const [micError, setMicError] = useState<string | null>(null);
  const [sideBySide, setSideBySide] = useState(false);
  const [arrangeError, setArrangeError] = useState<string | null>(null);
  const recorder = useRecorder();
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings | null>(null);
  const { language }: { language: VoiceLanguage } = useI18n();
  const speaker = useSpeaker(language);
  const followUpRef = useRef(0);

  useChatEvents(onEvent, dispatch, state.sessionKey);

  // The browser opens beside this window: make room for it the first time it is used.
  useEffect(
    () =>
      onEvent((ev) => {
        const tool = ev.event === "tool.execute" || ev.event === "tool.approval.requested" ? (ev.payload as { toolName?: string }).toolName : undefined;
        if (tool?.includes("playwright__")) void window.yggdrasil.browserLayout.makeRoom();
      }),
    [onEvent],
  );

  const loadWhisperSettings = useCallback(async () => {
    const [whisper, stt, voice, browser] = await Promise.all([
      window.yggdrasil.whisper.getSettings(),
      window.yggdrasil.stt.getSettings(),
      window.yggdrasil.voice.getSettings(),
      window.yggdrasil.browserLayout.getSettings(),
    ]);
    setSideBySide(browser.sideBySide);
    applyLanguage(voice.language);
    setVoiceSettings(voice);
    setWhisperSettings(whisper);
    setSttSettings(stt);
  }, []);

  // Separate subscription from useChatEvents — reading the final text out to
  // speak it is a distinct concern from folding it into chat state, and
  // multiple onEvent subscribers are fine (GatewayClient fans out to all of
  // them). Reads messages via a ref (rather than putting state.messages in
  // the deps array below) so this doesn't resubscribe on every delta/tool
  // message — only the ref needs to stay current, not the closure.
  const messagesRef = useRef(state.messages);
  messagesRef.current = state.messages;
  const stoppedRef = useRef(state.stopped);
  stoppedRef.current = state.stopped;

  useEffect(() => {
    return onEvent((ev) => {
      if (ev.event !== "chat.segment" && ev.event !== "chat.final") return;
      const p = ev.payload as ChatFinalPayload;
      if (p.sessionKey && p.sessionKey !== state.sessionKey) return;
      // Nothing more is said about a turn the user stopped.
      if (stoppedRef.current) return;
      if (ev.event === "chat.segment") {
        // "Let me check…": said now, while the work it announces goes on.
        const { text, reply } = p as ChatSegmentPayload;
        if (isJunkReply(text.trim())) return;
        // An answer given while a subagent works is said whole, and can be followed up without the wake phrase.
        void speaker.speak(text, { droppable: !reply }).then(() => {
          if (reply) followUpRef.current = Date.now() + FOLLOW_UP_MS;
        });
      } else {
        void speaker.speak(fallbackReplyText(p.closingText ?? p.text, messagesRef.current)).then(() => {
          followUpRef.current = Date.now() + FOLLOW_UP_MS;
        });
      }
    });
  }, [onEvent, state.sessionKey, speaker.speak]);

  const activeAgentRef = useRef<string | null>(null);

  /** After Settings: the engine or its model may be another one. A new engine starts a new conversation. */
  const reloadAgents = useCallback(async () => {
    const [agentsRes, providersRes] = await Promise.all([
      call<{ agents: AgentInfo[]; defaultAgent: string }>("agents.list"),
      call<{ providers: ProviderInfo[] }>("providers.list"),
    ]);
    const previous = activeAgentRef.current;
    activeAgentRef.current = agentsRes.defaultAgent;
    dispatch({ type: "SET_AGENTS", agents: agentsRes.agents, defaultAgent: agentsRes.defaultAgent });
    dispatch({ type: "SET_PROVIDERS", providers: providersRes.providers ?? [] });
    if (previous !== agentsRes.defaultAgent) {
      dispatch({ type: "SWITCH_AGENT", agentId: agentsRes.defaultAgent, sessionKey: newSessionKey() });
    }
  }, [call]);

  useEffect(() => {
    (async () => {
      try {
        const [agentsRes, providersRes] = await Promise.all([
          call<{ agents: AgentInfo[]; defaultAgent: string }>("agents.list"),
          call<{ providers: ProviderInfo[] }>("providers.list"),
          loadWhisperSettings(),
          speaker.loadSettings(),
        ]);
        dispatch({ type: "SET_AGENTS", agents: agentsRes.agents, defaultAgent: agentsRes.defaultAgent });
        dispatch({ type: "SET_PROVIDERS", providers: providersRes.providers ?? [] });
        dispatch({ type: "SET_SESSION_KEY", sessionKey: newSessionKey() });
        activeAgentRef.current = agentsRes.defaultAgent;
        const saved = localStorage.getItem(AGENT_STORAGE_KEY);
        if (saved && saved !== agentsRes.defaultAgent && agentsRes.agents.some((a) => a.id === saved)) {
          await call("config.patch", { defaultAgent: saved });
          activeAgentRef.current = saved;
          dispatch({ type: "SWITCH_AGENT", agentId: saved, sessionKey: newSessionKey() });
        }
        localStorage.removeItem(AGENT_STORAGE_KEY);
      } catch (err) {
        dispatch({
          type: "ADD_SYSTEM_MESSAGE",
          text: t("chat.loadFailed", { error: err instanceof Error ? err.message : String(err) }),
        });
      }
    })();
  }, [call, loadWhisperSettings, speaker.loadSettings]);

  const send = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || !state.sessionKey) return;
      dispatch({ type: "ADD_USER_MESSAGE", text: trimmed });
      // A new request: what was left to say about the previous one is over.
      // Not while a permission is being asked aloud: the answer would be to words never heard.
      if (state.pendingApprovals.length === 0) speaker.stop();
      try {
        // The gateway keeps the mode in memory only, so it is set again with every request.
        await call("tools.setApprovalMode", { sessionKey: state.sessionKey, mode: voiceSettings?.approvalLevel ?? "auto" });
        // Through the queue: it answers at once, and a message sent while a turn works reaches that turn.
        const { item } = await call<{ item: { id: string } }>("chat.queue.add", {
          message: trimmed,
          sessionKey: state.sessionKey,
          agentId: state.activeAgentId ?? undefined,
          channelId: CHANNEL_ID,
          accountId: ACCOUNT_ID,
          senderId: "user",
        });
        // Does nothing when the message already started its own turn.
        await call("chat.queue.sendNow", { sessionKey: state.sessionKey, id: item.id });
      } catch (err) {
        dispatch({ type: "ADD_SYSTEM_MESSAGE", text: `Error: ${err instanceof Error ? err.message : String(err)}` });
      }
    },
    [call, state.sessionKey, state.activeAgentId, voiceSettings?.approvalLevel, state.pendingApprovals.length, speaker.stop],
  );

  /** Returns why it couldn't, to show or say; null when both windows are in place. */
  const arrangeWindows = useCallback(async (): Promise<string | null> => {
    setArrangeError(null);
    let problem: string | null = null;
    try {
      if (!sideBySide) {
        problem = t("arrange.off");
      } else {
        const bounds = await window.yggdrasil.browserLayout.arrange();
        if (bounds) await call("mcp.placeWindow", { serverId: "playwright", bounds });
        else problem = t("arrange.narrow");
      }
    } catch (err) {
      problem = err instanceof Error ? err.message : String(err);
    }
    setArrangeError(problem);
    return problem;
  }, [call, language, sideBySide]);

  /** True when the request was for the app itself, so it doesn't go to the model. */
  const runCommand = useCallback(
    (request: string): boolean => {
      if (voiceCommand(request) !== "arrange") return false;
      void arrangeWindows().then((problem) => speaker.speak(problem ?? t("chat.done"), { force: true }));
      return true;
    },
    [arrangeWindows, speaker.speak],
  );


  const onMicDown = useCallback(() => {
    setMicError(null);
    void recorder.start(voiceSettings?.micId);
  }, [recorder, voiceSettings?.micId]);

  const onMicUp = useCallback(async () => {
    const wav = await recorder.stop();
    if (!whisperSettings || !sttSettings) return;
    if (!wav) {
      setMicError(t("mic.noAudio"));
      return;
    }
    const useCloud = sttSettings.source === "cloud";
    if (sttSettings.source === "local" && !whisperSettings.binaryPath) {
      setMicError(t("mic.noWhisper"));
      return;
    }
    try {
      const transcript = useCloud
        ? await window.yggdrasil.stt.transcribeCloud(wav, sttSettings.cloud)
        : sttSettings.source === "parakeet"
          ? await window.yggdrasil.speech.transcribe(wav)
          : await window.yggdrasil.whisper.transcribe(wav, whisperSettings);
      if (transcript) {
        setMicError(null);
        const spoken = afterWakePhrase(transcript, voiceSettings?.wakePhrase ?? "", voiceSettings?.wakeVariants) ?? transcript;
        if (!runCommand(spoken)) await send(transcript);
      } else {
        setMicError(t("mic.silence"));
      }
    } catch (err) {
      setMicError(err instanceof Error ? err.message : String(err));
    }
  }, [recorder, whisperSettings, sttSettings, send, runCommand, voiceSettings?.wakePhrase, voiceSettings?.wakeVariants]);

  const respondToApproval = useCallback(
    (requestId: string, approved: boolean) => {
      void call("tools.approve", { requestId, approved });
    },
    [call],
  );

  const busy = state.isTurnActive || state.isStreaming;

  /** Ends the turn in progress: the model, its tools, what is being said and any question about it. */
  const stopTurn = () => {
    if (!state.sessionKey) return;
    const waiting = state.pendingApprovals;
    stoppedRef.current = true;
    approvalVoice.clear();
    speaker.stop();
    dispatch({ type: "STOP" });
    void call("chat.cancel", { sessionKey: state.sessionKey, clearQueue: true })
      .catch(() => undefined)
      .then(() => waiting.forEach((approval) => respondToApproval(approval.requestId, false)));
  };
  const stopRef = useRef(stopTurn);
  stopRef.current = stopTurn;

  useEffect(() => {
    if (!busy || showSettings) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") stopRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, showSettings]);

  // Spoken approvals. The object outlives renders, so it reads what changes through a ref.
  const latest = useRef({ language, speak: speaker.speak, respond: respondToApproval });
  latest.current = { language, speak: speaker.speak, respond: respondToApproval };
  const [approvalVoice] = useState(
    () =>
      new ApprovalVoice({
        language: () => latest.current.language,
        speak: (text, wanted) => latest.current.speak(text, { force: true, wanted }),
        respond: (requestId, approved) => latest.current.respond(requestId, approved),
      }),
  );

  const handsFreeOn = voiceSettings?.handsFree === true;
  const askedRef = useRef(new Set<string>());
  useEffect(() => {
    if (!handsFreeOn) {
      approvalVoice.clear();
      askedRef.current.clear();
      return;
    }
    const pending = new Set(state.pendingApprovals.map((a) => a.requestId));
    for (const id of askedRef.current) {
      if (!pending.has(id)) {
        askedRef.current.delete(id);
        approvalVoice.resolved(id);
      }
    }
    for (const approval of state.pendingApprovals) {
      if (!askedRef.current.has(approval.requestId)) {
        askedRef.current.add(approval.requestId);
        approvalVoice.add(approval);
      }
    }
  }, [state.pendingApprovals, handsFreeOn, approvalVoice]);

  const onUtterance = useCallback(
    (text: string) => {
      // While something waits for approval, what is heard is only ever an answer to it.
      if (approvalVoice.pending) {
        approvalVoice.heard(text);
        return;
      }
      const wake = voiceSettings?.wakePhrase ?? "";
      const addressed = afterWakePhrase(text, wake, voiceSettings?.wakeVariants);
      const request = addressed ?? (Date.now() < followUpRef.current ? text : null);
      if (request === null) return;
      if (!request) {
        followUpRef.current = Date.now() + FOLLOW_UP_MS;
        void speaker.speak(t("voice.yes"), { force: true }).then(() => {
          followUpRef.current = Date.now() + FOLLOW_UP_MS;
        });
        return;
      }
      followUpRef.current = 0;
      if (!runCommand(request)) void send(request);
    },
    [approvalVoice, voiceSettings?.wakePhrase, voiceSettings?.wakeVariants, language, speaker.speak, send, runCommand],
  );

  // Training listens on its own, and what it hears must not also run as a request.
  const [training, setTraining] = useState(false);
  const handsFree = useHandsFree(handsFreeOn && !training, speaker.speakingRef, onUtterance, { micId: voiceSettings?.micId });

  const toggleHandsFree = useCallback(async () => {
    if (!voiceSettings) return;
    const next = { ...voiceSettings, handsFree: !voiceSettings.handsFree };
    if (next.handsFree && !(await window.yggdrasil.speech.modelsReady())) {
      setMicError(t("mic.needsModel"));
      return;
    }
    setMicError(null);
    setVoiceSettings(next);
    await window.yggdrasil.voice.saveSettings(next);
  }, [voiceSettings]);

  const activeAgent = state.agents.find((a) => a.id === state.activeAgentId);
  const agentStatus = deriveAgentStatus(state, speaker.isSpeaking);

  return (
    <div className="app-shell">
      <TitleBar detail={activeAgent ? `${activeAgent.provider ?? "?"}/${activeAgent.model ?? "default"}` : undefined} />

      <div className="avatar-toolbar">
        <span className="avatar-toolbar-space" />
        {sideBySide && (
          <Button variant="ghost" size="sm" title={t("arrange.title")} onClick={() => void arrangeWindows()}>
            <Squares2X2Icon className="hero-icon" /> {t("arrange.button")}
          </Button>
        )}
        <Button variant={handsFreeOn ? "primary" : "ghost"} size="sm" onClick={() => void toggleHandsFree()}>
          <SignalIcon className="hero-icon" /> {handsFreeOn ? (handsFree.listening ? t("handsfree.listening") : t("handsfree.starting")) : t("handsfree.name")}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setShowSettings(true)}>
          <Cog6ToothIcon className="hero-icon" /> {t("settings.title")}
        </Button>
      </div>

      <AgentStatusBar status={agentStatus} />
      {speaker.isSpeaking && (
        <div className="speech-controls">
          {speaker.isPaused ? (
            <Button variant="secondary" size="sm" onClick={speaker.resume}>
              <PlayIcon className="hero-icon" /> {t("speech.resume")}
            </Button>
          ) : (
            <Button variant="secondary" size="sm" onClick={speaker.pause}>
              <PauseIcon className="hero-icon" /> {t("speech.pause")}
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={speaker.stop}>
            <StopIcon className="hero-icon" /> {t("speech.stop")}
          </Button>
        </div>
      )}

      <MessageList
        messages={state.messages}
        streamingText={state.streamingText}
        isStreaming={state.isStreaming}
        isTurnActive={state.isTurnActive && !state.awaitingAgents}
        runningTools={state.runningTools}
        empty={{ title: t("chat.emptyTitle"), body: t("chat.emptyBody") }}
      />

      {state.pendingApprovals[0] && (
        <ApprovalBar key={state.pendingApprovals[0].requestId} approval={state.pendingApprovals[0]} onRespond={respondToApproval} />
      )}

      {arrangeError && <p className="error mic-error">{arrangeError}</p>}
      {micError && <p className="error mic-error">{micError}</p>}
      {handsFree.error && <p className="error mic-error">{handsFree.error}</p>}
      {handsFree.warning && <p className="error mic-error">{handsFree.warning}</p>}
      {speaker.error && <p className="error mic-error">TTS: {speaker.error}</p>}

      <form
        className="chat-input"
        onSubmit={(e) => {
          e.preventDefault();
          void send(textDraft);
          setTextDraft("");
        }}
      >
        <button
          type="button"
          className={`mic-button ${recorder.status === "recording" ? "recording" : ""}`}
          title={recorder.status === "recording" ? t("mic.release") : t("mic.hold")}
          aria-label={recorder.status === "recording" ? t("mic.recording") : t("mic.hold")}
          onMouseDown={onMicDown}
          onMouseUp={() => void onMicUp()}
          onMouseLeave={() => recorder.status === "recording" && void onMicUp()}
          disabled={recorder.status === "processing" || handsFreeOn}
        >
          <MicrophoneIcon className="hero-icon" />
        </button>
        <div className="chat-input-main">
          <div className="chat-input-textarea-wrap">
            <textarea
              rows={2}
              value={textDraft}
              onChange={(e) => setTextDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder={t("chat.placeholder")}
            />
          </div>
        </div>
        {busy && (
          <button type="button" className="chat-stop" title={`${t("chat.stop")} (Esc)`} onClick={stopTurn}>
            <StopIcon className="hero-icon" /> {t("chat.stop")}
          </button>
        )}
        <button type="submit" disabled={!textDraft.trim()}>
          {t("chat.send")}
        </button>
      </form>

      {showSettings && (
        <SettingsView
          onTraining={setTraining}
          onClose={() => {
            setShowSettings(false);
            void loadWhisperSettings();
            void speaker.loadSettings();
            void reloadAgents();
          }}
        />
      )}
    </div>
  );
}
