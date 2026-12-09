/**
 * The TUI draws on the terminal's normal screen, right under whatever is already printed, so with little or no
 * conversation the input would sit near the top of the pane. Printing blank lines first moves the cursor down so the
 * first frame ends at the bottom; messages then grow upward from the input, like a chat.
 */

/** Rows of the first frame: the banner, the input box and the two status lines. */
export const EMPTY_FRAME_ROWS = 8;

/** Rows of the frame once there is a conversation: the input box and the two status lines. */
export const CHAT_FRAME_ROWS = 5;

/** Blank lines that put a frame of `frameRows` rows at the bottom of a screen with `rows` rows. */
export function bottomPadding(rows: number, frameRows: number = EMPTY_FRAME_ROWS): string {
  return "\n".repeat(Math.max(0, rows - frameRows));
}
