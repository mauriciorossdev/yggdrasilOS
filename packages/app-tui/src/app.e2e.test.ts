import { EventEmitter } from "node:events";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import React from "react";
import { render as inkRender } from "ink";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "ink-testing-library";
import { App } from "./components/App.js";
import { createTestPlatform } from "../../../test/helpers/index.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitForFrame(lastFrame: () => string | undefined, needle: string, timeoutMs = 8000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const frame = lastFrame() ?? "";
    if (frame.includes(needle)) return frame;
    await sleep(50);
  }
  throw new Error(`timed out waiting for "${needle}"; last frame:\n${lastFrame()}`);
}

describe("TUI against a real gateway", () => {
  let platform: Awaited<ReturnType<typeof createTestPlatform>>;
  let unmount: (() => void) | undefined;
  let workspaceRoot: string;

  // An empty project, so a developer's own yggdrasil.config.json can't change what the TUI shows. The folder name
  // is the public repository's: the status bar includes it, and its length decides where the line breaks.
  beforeEach(async () => {
    workspaceRoot = join(await mkdtemp(join(tmpdir(), "ygg-tui-")), "yggdrasilOS");
    await mkdir(workspaceRoot);
  });

  afterEach(async () => {
    unmount?.();
    unmount = undefined;
    await platform?.close();
  });

  it("connects, chats, and opens the /tools and /turns views", async () => {
    platform = await createTestPlatform({
      startServer: true,
      workspaceRoot,
      configOverride: { agents: [{ id: "default", provider: "builtin", model: "echo" }] },
    });

    const app = render(React.createElement(App, { gatewayUrl: `ws://127.0.0.1:${platform.gatewayPort}` }));
    unmount = app.unmount;

    await waitForFrame(app.lastFrame, "agent:default");

    const type = async (text: string) => {
      for (const ch of text) {
        app.stdin.write(ch);
        await sleep(5);
      }
      await sleep(30);
      app.stdin.write("\r");
    };

    await type("hola tui");
    await waitForFrame(app.lastFrame, "echo: hola tui");

    await type("/turns");
    // "Recent turns" alone also appears in the autocomplete row, so wait for text only the view has.
    const turns = await waitForFrame(app.lastFrame, "gateway-wide");
    expect(turns).not.toContain("No turns recorded");
    expect(turns).toContain("this session");
    app.stdin.write("\u001B");
    await sleep(150);

    await type("/tools");
    await waitForFrame(app.lastFrame, "pgup/pgdn");
  });

  it("starts in the requested approval mode and applies it on the gateway", async () => {
    platform = await createTestPlatform({
      startServer: true,
      workspaceRoot,
      configOverride: { agents: [{ id: "default", provider: "builtin", model: "echo" }] },
    });

    const app = render(
      React.createElement(App, { gatewayUrl: `ws://127.0.0.1:${platform.gatewayPort}`, initialMode: "plan" }),
    );
    unmount = app.unmount;

    await waitForFrame(app.lastFrame, "agent:default");
    const frame = await waitForFrame(app.lastFrame, "plan");
    expect(frame).toContain("plan");
  });

  it("prints each finished message into the terminal's history once, and redraws only a short frame", async () => {
    platform = await createTestPlatform({
      startServer: true,
      workspaceRoot,
      configOverride: { agents: [{ id: "default", provider: "builtin", model: "echo" }] },
    });

    const ROWS = 30;
    const stdout = Object.assign(new EventEmitter(), {
      columns: 100,
      rows: ROWS,
      isTTY: true,
      chunks: [] as string[],
      write(chunk: string) {
        this.chunks.push(chunk);
        return true;
      },
    });
    let queued: string | null = null;
    const stdin = Object.assign(new EventEmitter(), {
      isTTY: true,
      setRawMode() {},
      setEncoding() {},
      ref() {},
      unref() {},
      resume() {},
      pause() {},
      read() {
        const data = queued;
        queued = null;
        return data;
      },
    });
    const press = async (keys: string) => {
      queued = keys;
      stdin.emit("readable");
      await sleep(5);
    };
    const type = async (text: string) => {
      for (const ch of text) await press(ch);
      await sleep(30);
      await press("\r");
    };
    const strip = (s: string) => s.replace(/\u001B\[[0-9;?]*[A-Za-z]/g, "");
    const lastScreen = () => strip(stdout.chunks.filter((c) => c.includes("agent:")).at(-1) ?? "").split("\n");

    const instance = inkRender(React.createElement(App, { gatewayUrl: `ws://127.0.0.1:${platform.gatewayPort}` }), {
      stdout: stdout as never,
      stdin: stdin as never,
      exitOnCtrlC: false,
      patchConsole: false,
      // Ink turns itself non-interactive when CI is set and then only writes the last frame.
      interactive: true,
    });
    unmount = () => instance.unmount();

    const written = () => strip(stdout.chunks.join(""));
    await waitForFrame(() => lastScreen().join("\n"), "agent:default");
    await type("unica");
    await waitForFrame(written, "echo: unica");
    await sleep(200);

    // Going to a view and back must not print the conversation again.
    await type("/turns");
    await waitForFrame(written, "gateway-wide");
    await press("\u001B");
    await sleep(200);

    // The reply only ever lives in the printed history, so seeing it once means nothing was printed again.
    expect(written().split("echo: unica").length - 1).toBe(1);
    expect(lastScreen().length).toBeLessThan(ROWS);
    expect(stdout.chunks.join("")).not.toContain("\u001B[?1049h");
  });
});
