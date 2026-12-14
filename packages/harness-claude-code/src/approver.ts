/**
 * Stdio MCP server given to claude as its --permission-prompt-tool. It only forwards each request
 * to the harness over localhost: the decision is made in Yggdrasil.
 *
 * With YGG_HOST_TOOLS set it is instead the server of Yggdrasil's own tools (delegating to other
 * agents), which the harness also runs.
 */
import { request } from "node:http";
import { createInterface } from "node:readline";

const { YGG_APPROVER_PORT: port, YGG_APPROVER_TOKEN: token, YGG_HOST_TOOLS: hostTools } = process.env;

const INSTRUCTIONS =
  "These tools manage the user's own team of agents in Yggdrasil (the Agent Flow canvas). When the user asks to " +
  "create an agent for the team, or to hand work to one (QA, Architect…), use them instead of your built-in Agent tool: " +
  "agentflow_list first, agentflow_add_agent if the role is missing, then invoke_agent with its handle.";
const send = (message: Record<string, unknown>) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);

// node:http on purpose: no default timeout, and a person may take long to answer.
function ask(body: unknown, path = "/", deny: unknown = { behavior: "deny", message: "Yggdrasil could not be reached to approve this." }): Promise<unknown> {
  return new Promise((resolve) => {
    const req = request({ host: "127.0.0.1", port, path, method: "POST", headers: { authorization: token ?? "" } }, (res) => {
      let data = "";
      res.on("data", (d) => (data += d));
      res.on("end", () => {
        try {
          resolve(res.statusCode === 200 ? JSON.parse(data) : deny);
        } catch {
          resolve(deny);
        }
      });
    });
    req.on("error", () => resolve(deny));
    req.end(JSON.stringify(body));
  });
}

createInterface({ input: process.stdin }).on("line", (line) => {
  void (async () => {
    const m = JSON.parse(line) as { id?: number; method: string; params?: { protocolVersion?: string; arguments?: unknown } };
    if (m.id === undefined) return;
    if (m.method === "initialize") {
      const info = hostTools ? { serverInfo: { name: "yggdrasil_team", version: "1" }, instructions: INSTRUCTIONS } : { serverInfo: { name: "yggdrasil_approver", version: "1" } };
      return send({ id: m.id, result: { protocolVersion: m.params?.protocolVersion, capabilities: { tools: {} }, ...info } });
    }
    if (hostTools && m.method === "tools/list") return send({ id: m.id, result: { tools: await ask({}, "/tools", []) } });
    if (hostTools && m.method === "tools/call") {
      const unreachable = { content: [{ type: "text", text: "Yggdrasil could not be reached." }], isError: true };
      return send({ id: m.id, result: await ask(m.params, "/call", unreachable) });
    }
    if (m.method === "tools/list") {
      const properties = { tool_name: { type: "string" }, input: { type: "object" }, tool_use_id: { type: "string" } };
      return send({ id: m.id, result: { tools: [{ name: "approve", description: "Asks the user for permission.", inputSchema: { type: "object", properties } }] } });
    }
    if (m.method === "tools/call") {
      const reply = await ask(m.params?.arguments ?? {});
      return send({ id: m.id, result: { content: [{ type: "text", text: JSON.stringify(reply) }] } });
    }
    send({ id: m.id, result: {} });
  })();
});
