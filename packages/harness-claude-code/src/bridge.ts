/** The harness side of the approver: a localhost server that only its own approver can use. */
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export type PermissionRequest = { tool_name: string; input: Record<string, unknown>; tool_use_id?: string };
export type PermissionReply = { behavior: "allow"; updatedInput: Record<string, unknown> } | { behavior: "deny"; message: string };

export type ToolListing = { name: string; description: string; inputSchema: Record<string, unknown> };
export type ToolReply = { content: Array<{ type: "text"; text: string }>; isError?: boolean };
/** What the second MCP server (Yggdrasil's own tools) asks for. */
export type HostBridge = { list(): Promise<ToolListing[]>; call(request: { name: string; arguments?: Record<string, unknown> }): Promise<ToolReply> };

export async function startBridge(decide: (request: PermissionRequest) => Promise<PermissionReply>, host?: HostBridge) {
  const token = randomBytes(24).toString("hex");
  const server = createServer((req, res) => {
    if (req.headers.authorization !== token) return void res.writeHead(403).end();
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      void (async () => {
        if (host && (req.url === "/tools" || req.url === "/call")) {
          let answer: ToolListing[] | ToolReply;
          try {
            answer = req.url === "/tools" ? await host.list() : await host.call(JSON.parse(body) as Parameters<HostBridge["call"]>[0]);
          } catch (error) {
            answer = { content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }], isError: true };
          }
          return void res.writeHead(200).end(JSON.stringify(answer));
        }
        let reply: PermissionReply;
        try {
          reply = await decide(JSON.parse(body) as PermissionRequest);
        } catch {
          reply = { behavior: "deny", message: "The approval failed." };
        }
        res.writeHead(200).end(JSON.stringify(reply));
      })();
    });
  });
  server.requestTimeout = 0;
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    token,
    port: (server.address() as AddressInfo).port,
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}
