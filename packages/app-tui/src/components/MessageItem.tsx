import React, { memo } from "react";
import { Box, Text } from "ink";
import { theme } from "../render/theme.js";
import { renderMarkdown } from "../render/markdown.js";
import { isUnifiedDiff, parseDiff } from "../render/diff.js";
import type { ChatMessage } from "../state/store.js";

const MAX_DIFF_LINES = 40;
const diffKindColor: Record<string, string> = {
  add: theme.success,
  del: theme.error,
  hunk: theme.secondary,
  meta: theme.dim,
  ctx: theme.dim,
};

type Props = {
  message: ChatMessage;
};

const roleConfig: Record<string, { label: string; color: string; icon: string }> = {
  user: { label: "You", color: theme.user, icon: "▸" },
  assistant: { label: "Assistant", color: theme.assistant, icon: "◆" },
  system: { label: "System", color: theme.system, icon: "⚙" },
  tool: { label: "Tool", color: theme.tool, icon: "⚡" },
};

function MessageItemImpl({ message }: Props): React.ReactElement {
  const cfg = roleConfig[message.role] ?? roleConfig.system!;

  if (message.role === "tool") {
    return (
      <Box flexDirection="column" marginBottom={1}>
        <Box gap={1}>
          <Text color={cfg.color}>
            {cfg.icon} {message.toolName ?? "tool"}
          </Text>
          <Text
            color={
              message.toolStatus === "ok"
                ? theme.success
                : message.toolStatus === "error"
                  ? theme.error
                  : theme.warning
            }
          >
            [{message.toolStatus ?? "done"}]
          </Text>
        </Box>
        {message.text && isUnifiedDiff(message.text) ? (
          <Box flexDirection="column" marginLeft={2}>
            {parseDiff(message.text).slice(0, MAX_DIFF_LINES).map((dl, i) => (
              <Text key={i} color={diffKindColor[dl.kind] ?? theme.dim}>
                {dl.text}
              </Text>
            ))}
            {parseDiff(message.text).length > MAX_DIFF_LINES && (
              <Text color={theme.dim}>… {parseDiff(message.text).length - MAX_DIFF_LINES} more lines</Text>
            )}
          </Box>
        ) : message.text ? (
          <Box marginLeft={2}>
            <Text color={theme.dim} wrap="wrap">
              {message.text.length > 500
                ? message.text.slice(0, 500) + "…"
                : message.text}
            </Text>
          </Box>
        ) : null}
      </Box>
    );
  }

  const time = <Text color={theme.dim}>{new Date(message.timestamp).toLocaleTimeString()}</Text>;

  // What the user sent: no label, on a lighter background, with the time under it.
  if (message.role === "user") {
    return (
      <Box flexDirection="column" marginBottom={1}>
        <Box backgroundColor={theme.userBg} paddingX={1}>
          <Text wrap="wrap">{message.text}</Text>
        </Box>
        <Box paddingX={1}>{time}</Box>
      </Box>
    );
  }

  // The reply: no label either, the time under it.
  if (message.role === "assistant") {
    return (
      <Box flexDirection="column" marginBottom={1}>
        <Text wrap="wrap">{renderMarkdown(message.text)}</Text>
        {time}
      </Box>
    );
  }

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Box gap={1}>
        <Text color={cfg.color} bold>
          {cfg.icon} {cfg.label}
        </Text>
        {time}
      </Box>
      <Box marginLeft={2}>
        <Text wrap="wrap">{message.text}</Text>
      </Box>
    </Box>
  );
}

export const MessageItem = memo(MessageItemImpl);
