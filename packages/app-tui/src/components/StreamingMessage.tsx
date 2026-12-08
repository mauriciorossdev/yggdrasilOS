import React from "react";
import { Box, Text } from "ink";
import Spinner from "ink-spinner";
import { theme } from "../render/theme.js";
import { renderMarkdown } from "../render/markdown.js";
import { lastRows } from "../render/fit.js";

type Props = {
  text: string;
  isActive: boolean;
  maxRows: number;
  width: number;
};

export function StreamingMessage({ text, isActive, maxRows, width }: Props): React.ReactElement | null {
  if (!isActive && !text) return null;

  const rendered = text ? renderMarkdown(text) : "";
  // Only its end while it is being written; the whole reply goes to the history when it finishes.
  const { text: display, hidden: hiddenAbove } = lastRows(rendered, maxRows, width);

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Box gap={1}>
        <Text color={theme.assistant} bold>
          ◆ Assistant
        </Text>
        {isActive && (
          <Text color={theme.warning}>
            <Spinner type="dots" />
          </Text>
        )}
      </Box>
      {hiddenAbove > 0 && (
        <Box marginLeft={2}>
          <Text color={theme.dim}>↑ {hiddenAbove} lines above — streaming…</Text>
        </Box>
      )}
      <Box marginLeft={2}>
        <Text wrap="wrap">{display}</Text>
      </Box>
    </Box>
  );
}
