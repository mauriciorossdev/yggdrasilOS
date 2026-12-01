import { useState } from "react";
import { ArrowPathIcon, CheckIcon, ChevronRightIcon, ExclamationTriangleIcon, StopIcon, XMarkIcon } from "@heroicons/react/20/solid";
import type { AgentRunInfo } from "../types.js";
import { useI18n } from "../i18n/index.js";
import { Markdown } from "./Markdown.js";
import { formatToolResult, summarizeArgs } from "./toolFormat.js";

const ICONS = { running: ArrowPathIcon, waiting: ExclamationTriangleIcon, done: CheckIcon, failed: XMarkIcon, stopped: StopIcon };

function ToolStep({ step }: { step: Extract<AgentRunInfo["steps"][number], { kind: "tool" }> }) {
  const summary = summarizeArgs(step.args);
  if (step.status === "running") {
    return (
      <div className="tool-running">
        <span className="spinner" />
        {step.name}
        {summary ? ` · ${summary}` : ""}
      </div>
    );
  }
  const { body } = formatToolResult(step.result ?? "");
  const ok = step.status === "ok";
  return (
    <div className={`bubble tool tool-compact ${ok ? "tool-ok" : "tool-error"}`}>
      <div className="tool-header">
        <span className="tool-icon">{ok ? <CheckIcon className="hero-icon" /> : <XMarkIcon className="hero-icon" />}</span>
        <span className="tool-name">{step.name}</span>
        {summary && <span className="tool-args">{summary}</span>}
      </div>
      {body && (
        <details className="tool-output">
          <summary>{body.split("\n", 1)[0]!.slice(0, 90)}</summary>
          <pre className="tool-result">{body}</pre>
        </details>
      )}
    </div>
  );
}

/** One subagent: a header that says what it's doing, and its steps, expandable. */
export function AgentSection({ agent }: { agent: AgentRunInfo }) {
  const { t } = useI18n();
  // Open while there's something to watch or answer; a click wins over that.
  const [choice, setChoice] = useState<boolean | null>(null);
  const open = choice ?? agent.status !== "done";
  const Icon = ICONS[agent.status];

  const actions = agent.steps.filter((s) => s.kind !== "text").length;
  const current = [...agent.steps].reverse().find((s) => s.kind === "tool" && s.status === "running");
  const seconds = agent.endedAt ? Math.max(1, Math.round((agent.endedAt - agent.startedAt) / 1000)) : 0;
  const note =
    agent.status === "waiting"
      ? t("chat.agent.waiting")
      : agent.status === "running"
        ? current?.kind === "tool"
          ? `${current.name} · ${summarizeArgs(current.args, 40)}`
          : t("chat.agent.running")
        : agent.status === "done"
          ? t("chat.agent.done", { seconds })
          : agent.status === "failed"
            ? t("chat.agent.failed")
            : t("chat.agent.stopped");

  return (
    <div className={`bubble tool tool-compact agent-section agent-${agent.status}`}>
      <button type="button" className="agent-header" aria-expanded={open} onClick={() => setChoice(!open)}>
        <ChevronRightIcon className="hero-icon agent-chevron" />
        <span className="tool-icon">
          <Icon className="hero-icon agent-icon" />
        </span>
        <span className="tool-name">{t("chat.agent.label")}</span>
        <span className="agent-title">{agent.name}</span>
        {agent.type && <span className="agent-type">{agent.type}</span>}
        {agent.background && <span className="agent-type">{t("chat.agent.background")}</span>}
        <span className="agent-note">
          {note}
          {actions > 0 && ` · ${t(actions === 1 ? "chat.agent.oneStep" : "chat.agent.steps", { count: actions })}`}
        </span>
      </button>
      {open && (
        <div className="agent-body">
          {agent.steps.map((step, i) =>
            step.kind === "tool" ? (
              <ToolStep key={step.id} step={step} />
            ) : step.kind === "agent" ? (
              <AgentSection key={step.agent.id} agent={step.agent} />
            ) : (
              <div key={`text-${i}`} className="agent-text">
                <Markdown text={step.text} />
              </div>
            ),
          )}
          {agent.steps.length === 0 && <div className="agent-empty">{t("chat.agent.noSteps")}</div>}
        </div>
      )}
    </div>
  );
}
