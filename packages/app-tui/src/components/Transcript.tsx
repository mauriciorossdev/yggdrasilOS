import React from "react";
import { Box, Static, Text } from "ink";
import { theme } from "../render/theme.js";
import { MessageItem } from "./MessageItem.js";
import type { ChatMessage } from "../state/store.js";

type Props = {
  messages: ChatMessage[];
  /** Changes when the conversation is replaced rather than extended (another session, /clear, a resync). */
  epoch: number;
  /** Changes when the terminal was cleared (a resize) and everything must be printed again. */
  redraw?: number;
};

/**
 * Finished messages, printed once into the terminal's normal history, so the mouse wheel, text selection and copying
 * are the terminal's own. It has to stay mounted for as long as the app runs: mounting it again prints everything again.
 */
export function Transcript({ messages, epoch, redraw = 0 }: Props): React.ReactElement {
  const items: Array<ChatMessage | null> = epoch > 0 ? [null, ...messages] : messages;
  return (
    <Static key={`${epoch}.${redraw}`} items={items}>
      {(message) =>
        message ? (
          <MessageItem key={message.id} message={message} />
        ) : (
          <Box key="start" marginBottom={1}>
            <Text color={theme.dim}>────────────────────</Text>
          </Box>
        )
      }
    </Static>
  );
}
