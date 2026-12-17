import { useEffect, useRef } from "react";
import { ArrowTopRightOnSquareIcon, CheckIcon, XMarkIcon } from "@heroicons/react/20/solid";
import type { ChatMessage } from "./chatReducer.js";
import { Markdown } from "./Markdown.js";
import { AgentSection } from "./AgentSection.js";
import { useI18n } from "../i18n/index.js";
import { useKitHost } from "../host.js";
import { formatToolResult, openableFilePath, summarizeArgs } from "./toolFormat.js";

type Props = {
  messages: ChatMessage[];
  streamingText: string;
  isStreaming: boolean;
  isTurnActive: boolean;
  runningTools: string[];
  /** Opens a project file in the side panel (the "open" button on a tool card that names one). */
  onOpenFile?: (relativePath: string) => void;
  /** What an empty conversation says, for an app whose chat isn't about a project. */
  empty?: { title: string; body: string };
};

function ToolBubble({ message, onOpenFile }: { message: ChatMessage; onOpenFile?: (relativePath: string) => void }) {
  const { t } = useI18n();
  const { projectPath } = useKitHost();
  const ok = message.toolStatus === "ok";
  const summary = summarizeArgs(message.toolArgs);
  const openPath = onOpenFile ? openableFilePath(message.toolArgs, projectPath) : null;
  const { body, note } = formatToolResult(message.text ?? "");
  const firstLine = body.split("\n", 1)[0] ?? "";
  const multiline = body.includes("\n") || body.length > 100;
  return (
    <div className={`bubble tool tool-compact ${ok ? "tool-ok" : "tool-error"}`}>
      <div className="tool-header">
        <span className="tool-icon">{ok ? <CheckIcon className="hero-icon" /> : <XMarkIcon className="hero-icon" />}</span>
        <span className="tool-name">{message.toolName}</span>
        {summary && <span className="tool-args">{summary}</span>}
        {note && <span className="tool-note">{note}</span>}
        {openPath && onOpenFile && (
          <button type="button" className="tool-open" title={t("chat.messages.openInPanel")} onClick={() => onOpenFile(openPath)}>
            <ArrowTopRightOnSquareIcon className="hero-icon" />
          </button>
        )}
      </div>
      {body &&
        (multiline ? (
          <details className="tool-output">
            <summary>{firstLine.length > 90 ? `${firstLine.slice(0, 89)}…` : firstLine || t("chat.messages.viewOutput")}</summary>
            <pre className="tool-result">{body}</pre>
          </details>
        ) : (
          <div className="tool-output-inline">{body}</div>
        ))}
      {message.toolImage && (
        <details className="tool-image">
          <summary>{message.toolImage.path ? message.toolImage.path : t("chat.messages.viewImage")}</summary>
          <img
            src={`data:${message.toolImage.mimeType};base64,${message.toolImage.base64}`}
            alt={message.toolName ? t("chat.messages.resultOf", { name: message.toolName }) : t("chat.messages.screenshot")}
          />
        </details>
      )}
    </div>
  );
}

const BOTTOM_THRESHOLD_PX = 48;

export function MessageList({ messages, streamingText, isStreaming, isTurnActive, runningTools, onOpenFile, empty }: Props) {
  const { t } = useI18n();
  const endRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  // Whether the user is pinned to the bottom — only then do we auto-scroll
  // on new content. Scrolling up mid-stream (to reread something while a
  // long response keeps arriving) unpins it so we stop yanking them back down.
  const pinnedToBottomRef = useRef(true);
  // A turn can sit silent for a while before its first delta or tool call
  // shows up (cold local-model load, planning before acting, ...) — without
  // this, sending a message looked like nothing was happening at all.
  const isThinking = isTurnActive && !isStreaming && runningTools.length === 0;

  useEffect(() => {
    if (pinnedToBottomRef.current) {
      endRef.current?.scrollIntoView({ block: "end" });
    }
  }, [messages.length, streamingText, isThinking]);

  // New user turn always resets the pin, so the next reply scrolls into view
  // even if the user was reading scrollback during the previous one.
  useEffect(() => {
    pinnedToBottomRef.current = true;
  }, [messages.length]);

  const handleScroll = () => {
    const el = containerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    pinnedToBottomRef.current = distanceFromBottom <= BOTTOM_THRESHOLD_PX;
  };

  const isEmpty = messages.length === 0 && !isStreaming && !isThinking && runningTools.length === 0;

  return (
    <div className="message-list" ref={containerRef} onScroll={handleScroll}>
      {isEmpty && (
        <div className="message-list-empty">
          <div>
            <p className="message-list-empty-title">{empty?.title ?? t("chat.messages.emptyTitle")}</p>
            <p>{empty?.body ?? t("chat.messages.emptyBody")}</p>
          </div>
        </div>
      )}
      {messages.map((m) =>
        m.role === "agent" && m.agent ? (
          <AgentSection key={m.id} agent={m.agent} />
        ) : m.role === "tool" ? (
          <ToolBubble key={m.id} message={m} onOpenFile={onOpenFile} />
        ) : m.role === "assistant" ? (
          <div key={m.id} className="bubble assistant">
            <Markdown text={m.text} />
          </div>
        ) : (
          <div key={m.id} className={`bubble ${m.role}`}>
            {m.text}
          </div>
        ),
      )}
      {isStreaming && (
        <div className="bubble assistant">
          <Markdown text={streamingText} />
          <span className="cursor">▌</span>
        </div>
      )}
      {isThinking && (
        <div className="bubble assistant thinking">
          <span className="thinking-dot" />
          <span className="thinking-dot" />
          <span className="thinking-dot" />
        </div>
      )}
      {runningTools.map((name) => (
        <div key={name} className="tool-running">
          <span className="spinner" />
          {name}
        </div>
      ))}
      <div ref={endRef} />
    </div>
  );
}
