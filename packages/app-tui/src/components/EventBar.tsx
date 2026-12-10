import React from "react";
import { Box, Text } from "ink";
import { theme } from "../render/theme.js";

type Props = {
  /** The line to show; nothing is drawn without one. */
  text: string | null;
};

/** One-line bar for short events (e.g. "Copied 38 characters"), between the conversation and the input. */
export function EventBar({ text }: Props): React.ReactElement | null {
  if (!text) return null;
  return (
    <Box backgroundColor={theme.eventBar.bg} paddingX={1}>
      <Text color={theme.eventBar.accent} backgroundColor={theme.eventBar.bg} bold>
        {"✓ "}
      </Text>
      <Text color={theme.eventBar.fg} backgroundColor={theme.eventBar.bg}>
        {text}
      </Text>
    </Box>
  );
}
