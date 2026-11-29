// The text a role adds to a node's prompt: a marked block, so it can be taken out again without touching the rest.

export const roleMarker = (label: string): string => `--- Role: ${label} ---`;

export const roleBlock = (label: string, prompt: string): string => `\n\n${roleMarker(label)}\n${prompt}\n`;

/**
 * Adds the role to `value`, or takes its block out. A block the user edited by hand is left as it is.
 */
export function toggleRole(value: string, label: string, prompt: string): string {
  if (!value.includes(roleMarker(label))) return value + roleBlock(label, prompt);
  return value.replace(roleBlock(label, prompt), () => "");
}
