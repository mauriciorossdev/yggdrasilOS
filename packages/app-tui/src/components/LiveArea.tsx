import React from "react";
import { Box, Text } from "ink";
import { theme } from "../render/theme.js";
import { StreamingMessage } from "./StreamingMessage.js";
import { ToolCallView } from "./ToolCallView.js";
import type { ToolExecutePayload } from "../client/types.js";

/** Rows taken by the input box, the status bar and the reply's own heading. */
const RESERVED_ROWS = 12;

type Props = {
  isEmpty: boolean;
  streamingText: string;
  isStreaming: boolean;
  isTurnActive: boolean;
  toolCalls: Map<string, ToolExecutePayload>;
  terminalRows: number;
  terminalColumns: number;
};

/** The part of the conversation that is still changing. */
export function LiveArea({ isEmpty, streamingText, isStreaming, isTurnActive, toolCalls, terminalRows, terminalColumns }: Props): React.ReactElement {
  return (
    <Box flexDirection="column">
      {isEmpty && !isStreaming && (
        <Box justifyContent="center" paddingY={1}>
          <Text color={theme.dim}>Yggdrasil TUI v2 — type a message to start</Text>
        </Box>
      )}
      <ToolCallView toolCalls={toolCalls} />
      <StreamingMessage
        text={streamingText}
        isActive={isTurnActive && isStreaming}
        maxRows={Math.max(3, terminalRows - RESERVED_ROWS)}
        width={Math.max(10, terminalColumns - 4)}
      />
      {isTurnActive && !isStreaming && (
        <Box gap={1} marginBottom={1}>
          <Text color={theme.warning}>⟳</Text>
          <Text color={theme.dim}>Thinking…</Text>
        </Box>
      )}
    </Box>
  );
}
