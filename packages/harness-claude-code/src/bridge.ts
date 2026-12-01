/** The harness side of the approver: a localhost server that only its own approver can use. */
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export type PermissionRequest = { tool_name: string; input: Record<string, unknown>; tool_use_id?: string };
export type PermissionReply = { behavior: "allow"; updatedInput: Record<string, unknown> } | { behavior: "deny"; message: string };

export async function startBridge(decide: (request: PermissionRequest) => Promise<PermissionReply>) {
  const token = randomBytes(24).toString("hex");
  const server = createServer((req, res) => {
    if (req.headers.authorization !== token) return void res.writeHead(403).end();
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      void (async () => {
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
