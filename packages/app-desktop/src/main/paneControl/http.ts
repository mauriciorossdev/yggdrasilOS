// Shared by paneControlServer.ts and its route modules.

import type { IncomingMessage, ServerResponse } from "node:http";

export type RouteRequest = { req: IncomingMessage; res: ServerResponse; url: URL; parts: string[] };

/** A bad `worktree` request (not a repo, name taken, ...): the HTTP handler answers 400 with the message. */
export class WorktreeError extends Error {}

export async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}
