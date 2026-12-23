import { ApprovalBar, MessageList, waitingElsewhere } from "@yggdrasil/ui-kit";
import type { useTerminalPanes } from "../terminal/terminalPanesStore.js";
import { ChatInput } from "./ChatInput.js";
import { ComposerMenu } from "./ComposerMenu.js";
import { ComposerToolbar } from "./ComposerToolbar.js";
import { QueuedMessages } from "./QueuedMessages.js";
import { useI18n } from "../i18n/index.js";
import { EngineUsageBar } from "./EngineUsageBar.js";
import type { useAttachments } from "./useAttachments.js";
import type { useChatSession } from "./useChatSession.js";

type Props = {
  chat: ReturnType<typeof useChatSession>;
  attachments: ReturnType<typeof useAttachments>;
  onOpenFile: (relativePath: string) => void;
  onManageAgents: () => void;
  terminalPanes: ReturnType<typeof useTerminalPanes>["panes"];
  onOpenTerminalPanel: (id: string) => void;
  /** Narrow column (the Browser tab's dock): the composer pickers fold into one menu. */
  compact?: boolean;
};

/** The conversation column: messages, the approval bar, the input and its toolbar. */
export function ChatPanel(props: Props) {
  const { chat, attachments, onOpenFile: openFile, onManageAgents, terminalPanes, onOpenTerminalPanel: openTerminalPanel } = props;
  const { state, dispatch, send, stop, resumeQueue, queueCall, setMode, cycleMode, respondApproval, selectSession } = chat;
  const { t } = useI18n();
  const Composer = props.compact ? ComposerMenu : ComposerToolbar;
  const elsewhere = waitingElsewhere(state)[0];
  const queue = state.sessionKey ? state.queues[state.sessionKey] : undefined;
  // An engine's turn can run for minutes without streaming text: keep "Stop" up for all of it.
  const busy = state.isStreaming || !!queue?.running || (!!state.sessionEngine && state.isTurnActive);
  const runningTools = [...state.toolCalls.values()]
    .filter((t) => t.status === "running")
    .map((t) => t.toolName);
  return (
        <>
          <MessageList
            messages={state.messages}
            streamingText={state.streamingText}
            isStreaming={state.isStreaming}
            isTurnActive={state.isTurnActive}
            runningTools={runningTools}
            onOpenFile={openFile}
          />
          {elsewhere && (
            <div className="approval-elsewhere" role="status">
              <span>{t("chat.waiting.notice", { tool: elsewhere.toolName })}</span>
              <button type="button" onClick={() => void selectSession(elsewhere.sessionKey!)}>
                {t("chat.waiting.go")}
              </button>
            </div>
          )}
          {state.pendingApproval && (
            <ApprovalBar key={state.pendingApproval.requestId} approval={state.pendingApproval} onRespond={respondApproval} />
          )}
          {queue && (
            <QueuedMessages
              items={queue.items}
              paused={queue.paused}
              onResume={resumeQueue}
              onEdit={(id, message) => queueCall("chat.queue.update", { id, message })}
              onRemove={(id) => queueCall("chat.queue.remove", { id })}
              onSendNow={(id) => queueCall("chat.queue.sendNow", { id })}
            />
          )}
          <ChatInput
            disabled={!state.sessionKey}
            isStreaming={busy}
            canQueue
            onSend={(text) => void send(text)}
            onStop={stop}
            stopLabel={queue?.items.length && !queue.paused ? t("chat.queue.pause") : undefined}
            queueing={!!queue?.paused}
            attachments={attachments.attachedFiles}
            onAttach={attachments.attachFile}
            onRemoveAttachment={attachments.removeAttachment}
            onCycleMode={cycleMode}
          />
          <Composer
            agents={state.agents}
            activeAgentId={state.activeAgentId}
            onSelectAgent={(agentId) => dispatch({ type: "SET_ACTIVE_AGENT", agentId })}
            onManageAgents={onManageAgents}
            providers={state.providers}
            modelOverride={state.modelOverride}
            onSelectModel={(override) => dispatch({ type: "SET_MODEL_OVERRIDE", override })}
            mode={state.mode}
            onSelectMode={setMode}
            terminalPanes={terminalPanes}
            onOpenTerminalPanel={openTerminalPanel}
            engines={state.engines}
            sessionEngine={state.sessionEngine}
            hasMessages={state.messages.length > 0}
          />
          {state.engines.some((e) => e.id === state.activeAgentId) && <EngineUsageBar usage={state.engineUsage} />}
        </>
  );
}
