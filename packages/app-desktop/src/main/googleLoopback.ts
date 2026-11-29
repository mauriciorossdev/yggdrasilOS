// Receives Google's redirect after consent: a one-off HTTP server on this computer
// (the desktop equivalent of the phone's custom URL scheme, which a Google "Web" client
// can't register). Only the callback with the expected `state` ends the wait.

import { createServer, type Server } from "node:http";

/** Fixed so it can be registered as an authorized redirect URI. */
export const GOOGLE_LOOPBACK_PORT = 42813;
const PATH = "/oauth/google/callback";
const TIMEOUT_MS = 10 * 60_000;

export const googleRedirectUri = (port = GOOGLE_LOOPBACK_PORT): string => `http://127.0.0.1:${port}${PATH}`;

export type GoogleCallback = { state: string; code?: string; error?: string };

let active: Server | null = null;

export function stopGoogleLoopback(): void {
  active?.close();
  active?.closeAllConnections();
  active = null;
}

/** Resolves once listening; `onCallback` fires at most once. */
export async function startGoogleLoopback(
  state: string,
  onCallback: (callback: GoogleCallback) => void,
  options: { port?: number; message?: string; timeoutMs?: number } = {},
): Promise<number> {
  stopGoogleLoopback();
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== PATH || url.searchParams.get("state") !== state) {
      response.writeHead(404).end();
      return;
    }
    const code = url.searchParams.get("code") ?? undefined;
    const error = url.searchParams.get("error") ?? (code ? undefined : "no code");
    response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" });
    response.end(options.message ?? "You can close this tab and go back to Yggdrasil.", () => stopGoogleLoopback());
    clearTimeout(timer);
    onCallback({ state, code, error });
  });
  const timer = setTimeout(() => stopGoogleLoopback(), options.timeoutMs ?? TIMEOUT_MS);
  timer.unref?.();
  server.on("close", () => clearTimeout(timer));
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? GOOGLE_LOOPBACK_PORT, "127.0.0.1", resolve);
  });
  active = server;
  const address = server.address();
  return typeof address === "object" && address ? address.port : (options.port ?? GOOGLE_LOOPBACK_PORT);
}
