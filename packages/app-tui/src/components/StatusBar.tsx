import React from "react";
import { Box, Text } from "ink";
import { theme } from "../render/theme.js";
import type { TuiState } from "../state/store.js";
import type { ApprovalMode } from "../client/types.js";
import { useTerminalSize } from "../hooks/useTerminalSize.js";

const MODE_STYLE: Record<ApprovalMode, { glyph: string; color: string; label?: string }> = {
  auto: { glyph: "◇", color: theme.dim, label: "manual" },
  "auto-safe": { glyph: "◈", color: theme.secondary, label: "auto" },
  plan: { glyph: "◐", color: theme.secondary },
  restrict: { glyph: "◆", color: theme.warning },
  yolo: { glyph: "●", color: theme.error },
};

type Props = {
  state: TuiState;
  /** Model this pane was started with; shown instead of the agent's own. */
  modelOverride?: string;
};

type Segment = {
  key: string;
  side: "left" | "right";
  /** Lower goes in first; 0 is shown even when it does not fit (and is cut). */
  priority: number;
  text: string;
  node: React.ReactNode;
};

const GAP = 2;

/** The segments that fit on one line, most important first, so a narrow pane never wraps the bar. */
function fit(segments: Segment[], width: number): Segment[] {
  const kept = new Set<Segment>();
  let used = 0;
  for (const segment of [...segments].sort((a, b) => a.priority - b.priority)) {
    const cost = segment.text.length + (kept.size > 0 ? GAP : 0);
    if (segment.priority > 0 && used + cost > width) continue;
    kept.add(segment);
    used += cost;
  }
  return segments.filter((s) => kept.has(s));
}

/** Last path segment of the workspace root ("/a/b/my-app" -> "my-app"), tolerant of Windows separators and trailing slashes. */
export function projectName(root: string | null): string | null {
  if (!root) return null;
  const parts = root.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? null;
}

function contextPercent(state: TuiState): { pct: number; color: string } | null {
  const inputTokens = state.lastUsage?.inputTokens;
  if (!inputTokens) return null;

  const activeAgentId = state.activeAgentId ?? state.defaultAgent;
  const agentInfo = state.agents.find((a) => a.id === activeAgentId);
  if (!agentInfo) return null;

  const used = agentInfo.auto ?? agentInfo;
  const providerInfo = state.providers.find((p) => p.id === used.provider);
  const modelInfo = providerInfo?.models.find((m) => m.id === used.model);
  const contextWindow = modelInfo?.contextWindow;
  if (!contextWindow) return null;

  const pct = Math.round((inputTokens / contextWindow) * 100);
  const color = pct > 90 ? theme.error : pct > 70 ? theme.warning : theme.success;
  return { pct, color };
}

export function StatusBar({ state, modelOverride }: Props): React.ReactElement {
  const { columns } = useTerminalSize();
  const agent = state.activeAgentId ?? state.defaultAgent ?? "—";
  const session = state.sessionTitle ?? (state.sessionKey ? state.sessionKey.slice(-8) : "none");
  const agentInfo = state.agents.find((a) => a.id === (state.activeAgentId ?? state.defaultAgent));
  const project = projectName(state.workspaceRoot);
  const ctx = contextPercent(state);
  // An automatic agent has no model of its own: show the one it would use.
  // The model this pane was started with wins over the agent's own.
  const model = modelOverride ?? agentInfo?.auto?.model ?? agentInfo?.model;
  const mode = MODE_STYLE[state.mode];
  const modeText = `${mode.glyph} ${mode.label ?? state.mode}`;
  const width = columns - 2; // padding

  const segments: Segment[] = [];
  const add = (key: string, side: Segment["side"], priority: number, text: string, node: React.ReactNode) =>
    segments.push({ key, side, priority, text, node });

  add("conn", "left", 0, "●", <Text color={state.connected ? theme.success : theme.error}>{state.connected ? "●" : "○"}</Text>);
  if (project) add("project", "left", 4, project, <Text color={theme.statusBar.accent}>{project}</Text>);
  // In a narrow pane the name goes alone, so it still fits next to the mode and the activity.
  const agentPrefix = width >= 50 ? "agent:" : "";
  add(
    "agent",
    "left",
    2,
    `${agentPrefix}${agent}`,
    <Text color={theme.statusBar.fg}>
      {agentPrefix}
      <Text color={theme.statusBar.accent}>{agent}</Text>
    </Text>,
  );
  add(
    "session",
    "left",
    5,
    `session:${session}`,
    <Text color={theme.statusBar.fg}>
      session:<Text color={theme.dim}>{session}</Text>
    </Text>,
  );
  if (ctx) add("ctx", "left", 3, `ctx:${ctx.pct}%`, <Text color={ctx.color}>ctx:{ctx.pct}%</Text>);

  add("mode", "right", 0, modeText, <Text color={mode.color} bold>{modeText}</Text>);
  const busy = state.isTurnActive || state.isStreaming;
  if (state.isCancelling) {
    add("activity", "right", 0, "■ cancelling…", <Text color={theme.warning}>■ cancelling…</Text>);
  } else if (state.retryNotice) {
    const retry = `↻ retrying in ${Math.max(1, Math.round(state.retryNotice.delayMs / 1000))}s (${state.retryNotice.reason}, attempt ${state.retryNotice.attempt})`;
    add("activity", "right", 0, retry, <Text color={theme.warning}>{retry}</Text>);
    add("cancel", "right", 6, "(esc to cancel)", <Text color={theme.dim}>(esc to cancel)</Text>);
  } else if (busy) {
    add("activity", "right", 1, "⟳ thinking…", <Text color={theme.warning}>⟳ thinking…</Text>);
    add("cancel", "right", 6, "(esc to cancel)", <Text color={theme.dim}>(esc to cancel)</Text>);
  }
  if (state.turnDurationMs != null && !state.isTurnActive) {
    const duration = `${state.turnDurationMs}ms`;
    add("duration", "right", 7, duration, <Text color={theme.dim}>{duration}</Text>);
  }
  ["ctrl+k:commands", "shift+tab:mode", "esc:back/cancel", "ctrl+c:cancel/quit"].forEach((hint, i) =>
    add(hint, "right", 8 + i, hint, <Text color={theme.dim}>{hint}</Text>),
  );

  const shown = fit(segments, width);
  const group = (side: Segment["side"]) => (
    <Box gap={GAP}>
      {shown
        .filter((s) => s.side === side)
        .map((s) => (
          <Text key={s.key} wrap="truncate-end">
            {s.node}
          </Text>
        ))}
    </Box>
  );

  return (
    <Box flexDirection="column" paddingX={1}>
      {model && (
        <Text color={theme.dim} wrap="truncate-end">
          {model}
        </Text>
      )}
      <Box justifyContent="space-between" columnGap={GAP}>
        {group("left")}
        {group("right")}
      </Box>
    </Box>
  );
}
