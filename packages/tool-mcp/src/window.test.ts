import { describe, expect, it } from "vitest";
import { createMcpManager, parseWindowBounds } from "./manager.js";

const bounds = { x: 514, y: 34, width: 998, height: 862 };

describe("placing the browser window", () => {
  it("takes whole numbers only, as they end up in code", () => {
    expect(parseWindowBounds({ ...bounds, extra: 1 })).toEqual(bounds);
    expect(() => parseWindowBounds({ ...bounds, x: "0 }); evil(" })).toThrow("whole numbers");
    expect(() => parseWindowBounds({ ...bounds, width: 0 })).toThrow("whole numbers");
    expect(() => parseWindowBounds(undefined)).toThrow("whole numbers");
  });

  it("asks the connected server to move its window, and says when it can't", async () => {
    const calls: Array<{ name: string; arguments: { code: string } }> = [];
    let failing = false;
    const manager = createMcpManager({
      connect: async () =>
        ({
          client: {
            callTool: async (request: (typeof calls)[number]) => {
              calls.push(request);
              return { isError: failing, content: [] };
            },
          },
          close: async () => {},
        }) as never,
      bridge: async () => [],
      addTool: () => {},
      removeTools: () => {},
      logger: { info: () => {}, error: () => {} },
    });
    await expect(manager.placeWindow("playwright", bounds)).rejects.toThrow("not connected");
    await manager.reconnect("playwright", { playwright: { transport: "stdio", command: "x" } });
    await manager.placeWindow("playwright", bounds);
    expect(calls[0]!.name).toBe("browser_run_code_unsafe");
    expect(calls[0]!.arguments.code).toContain("left: 514, top: 34, width: 998, height: 862");
    failing = true;
    await expect(manager.placeWindow("playwright", bounds)).rejects.toThrow("mcp.placeWindow");
  });
});
