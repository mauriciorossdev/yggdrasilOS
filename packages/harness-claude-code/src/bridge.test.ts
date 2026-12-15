import { request } from "node:http";
import { describe, expect, it } from "vitest";
import { startBridge } from "./bridge.js";

const post = (port: number, token: string, path: string, body: unknown) =>
  new Promise<{ status?: number; body: string }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method: "POST", headers: { authorization: token } }, (res) => {
      let data = "";
      res.on("data", (d) => (data += d));
      res.on("end", () => resolve({ status: res.statusCode, body: data }));
    });
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });

describe("host tools over the bridge", () => {
  it("lists and calls them only for whoever holds the token", async () => {
    const bridge = await startBridge(async () => ({ behavior: "deny", message: "no" }), {
      list: async () => [{ name: "invoke_agent", description: "d", inputSchema: {} }],
      call: async ({ name }) => {
        if (name !== "invoke_agent") throw new Error(`Unknown tool: ${name}`);
        return { content: [{ type: "text", text: "done" }] };
      },
    });
    try {
      expect(JSON.parse((await post(bridge.port, bridge.token, "/tools", {})).body)).toMatchObject([{ name: "invoke_agent" }]);
      expect(JSON.parse((await post(bridge.port, bridge.token, "/call", { name: "invoke_agent" })).body).content[0].text).toBe("done");
      expect(JSON.parse((await post(bridge.port, bridge.token, "/call", { name: "exec" })).body)).toMatchObject({ isError: true });
      expect((await post(bridge.port, "wrong", "/tools", {})).status).toBe(403);
    } finally {
      bridge.close();
    }
  });
});
