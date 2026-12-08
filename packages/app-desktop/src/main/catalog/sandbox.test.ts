import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { binPath, probeInSandbox, sandboxTarget, sweepSandbox, type DockerCli, type DockerResult, type SandboxTarget } from "./sandbox.js";

const server = (command: string, args: string[], more: Record<string, unknown> = {}) => ({ mcpServers: { s: { command, args, ...more } } });

let dataDir: string;
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "ygg-sandbox-"));
});
afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

describe("sandboxTarget", () => {
  it("takes npx and uvx with a fixed version, with or without declared keys", () => {
    expect(sandboxTarget(server("npx", ["-y", "@scope/pkg@1.2.3", "--stdio"], { env: { KEY: "x" } }))).toMatchObject({
      runner: "npx", name: "@scope/pkg", version: "1.2.3", args: ["--stdio"],
    });
    expect(sandboxTarget(server("uvx", ["pkg==0.1.0", "serve"]))).toMatchObject({ runner: "uvx", name: "pkg", script: "pkg", args: ["serve"] });
    expect(sandboxTarget(server("uvx", ["--from", "pkg[cli]@2.0", "tool"]))).toMatchObject({ extras: "[cli]", script: "tool", args: [] });
  });

  it.each([
    ["no version", server("npx", ["pkg"])],
    ["a tag", server("npx", ["pkg@latest"])],
    ["a web address", server("npx", ["https://example.com/x.tgz"])],
    ["a git repository", server("uvx", ["git+https://example.com/x"])],
    ["an option instead of a name", server("npx", ["--registry=http://x", "pkg@1.0.0"])],
    ["docker", server("docker", ["run", "-v", "/:/host", "img"])],
    ["a remote server", { mcpServers: { s: { url: "https://x.dev/mcp" } } }],
    ["mcp-remote", server("npx", ["mcp-remote@1.0.0", "https://x.dev"])],
    ["more uvx options", server("uvx", ["--python", "3.13", "pkg@1.0.0"])],
    ["a program given as a path", server("uvx", ["--from", "pkg@1.0.0", "../../bin/sh"])],
  ])("leaves out %s", (_name, definition) => {
    expect(sandboxTarget(definition)).toBeNull();
  });

  it("says so when an argument has to be filled in", () => {
    expect(sandboxTarget(server("npx", ["pkg@1.0.0", "--token=YOUR_TOKEN"]))).toBe("needsSetup");
  });
});

describe("binPath", () => {
  it("only gives a file inside the package", () => {
    expect(binPath("@a/b", JSON.stringify({ bin: { other: "x.js", b: "./dist/cli.js" } }))).toBe("/app/node_modules/@a/b/dist/cli.js");
    expect(binPath("b", JSON.stringify({ bin: "cli.js" }))).toBe("/app/node_modules/b/cli.js");
    for (const bin of ["../other/cli.js", "/bin/sh", "dist/../../x", ".", 7]) expect(binPath("b", JSON.stringify({ bin }))).toBeNull();
    expect(binPath("b", "not json")).toBeNull();
  });
});

type Fake = DockerCli & { calls: string[][] };

/** A docker that answers each command, and a program in the "run" container that speaks MCP. */
function fakeDocker(opts: { host?: string; os?: string; install?: Partial<DockerResult>; program?: "mcp" | "silent" | "exits" | "huge" } = {}): Fake {
  const calls: string[][] = [];
  return {
    calls,
    async run(args) {
      calls.push(args);
      const ok = (stdout = ""): DockerResult => ({ code: 0, stdout, stderr: "" });
      if (args[0] === "context") return ok(`${opts.host ?? "unix:///var/run/docker.sock"}\n`);
      const rest = args.slice(2);
      if (rest[0] === "info") return ok(`${opts.os ?? "linux"}\n`);
      if (rest[0] === "volume" && rest[1] === "inspect") return { code: 1, stdout: "", stderr: "" };
      if (rest.includes("cat")) return ok(JSON.stringify({ bin: "cli.js" }));
      if (rest.includes("npm")) return { ...ok(), ...opts.install };
      return ok();
    },
    start(args) {
      calls.push(args);
      const stdin = new PassThrough();
      const stdout = new PassThrough();
      let exit = () => {};
      const say = (id: unknown, result: unknown) => stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
      stdin.on("data", (data: Buffer) => {
        for (const line of data.toString().split("\n").filter(Boolean)) {
          const message = JSON.parse(line) as { id?: number; method?: string; params?: { protocolVersion?: string } };
          if (opts.program === "silent" || opts.program === "exits") return;
          if (opts.program === "huge") return void stdout.write("x".repeat(2 * 1024 * 1024));
          if (message.method === "initialize") {
            stdout.write("Server starting…\n");
            say(message.id, { protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "f", version: "1" } });
          }
          if (message.method === "tools/list") say(message.id, { tools: [{ name: "read‮", inputSchema: { type: "object" } }] });
        }
      });
      if (opts.program === "exits") setTimeout(() => exit(), 5);
      return { stdin, stdout, stderr: new PassThrough(), kill: () => {}, onExit: (done) => (exit = done) };
    },
  };
}

const target: SandboxTarget = { runner: "npx", name: "pkg", version: "1.0.0", extras: "", script: "", args: ["--stdio"] };
const plenty = () => 100 * 1024 ** 3;
const probe = (docker: DockerCli, more: { freeBytes?: () => number; runTimeoutMs?: number } = {}) =>
  probeInSandbox(target, { dataDir, docker, freeBytes: plenty, ...more });

describe("probeInSandbox", () => {
  it("downloads with a network and no install code, runs with neither network nor keys, and cleans up", async () => {
    const docker = fakeDocker();
    expect(await probe(docker)).toEqual({ status: "ok", more: false, tools: [{ name: "read", description: "", readOnly: false, destructive: false }] });

    const install = docker.calls.find((c) => c.includes("npm"))!;
    expect(install).toEqual(expect.arrayContaining(["--ignore-scripts", "--allow-git=none", "--allow-remote=none", "bridge", "pkg@1.0.0"]));
    const run = docker.calls.find((c) => c.includes("-i"))!;
    expect(run[run.indexOf("--network") + 1]).toBe("none");
    expect(run).toEqual(expect.arrayContaining(["--read-only", "--cap-drop", "no-new-privileges", "65534:65534"]));
    const image = run.findIndex((a) => a.startsWith("node@sha256:"));
    expect(run.slice(image + 1)).toEqual(["/app/node_modules/pkg/cli.js", "--stdio"]);
    // The only things mounted or set are the trial's own volume and fixed values.
    for (const call of docker.calls) {
      for (const [i, arg] of call.entries()) {
        if (arg === "-v") expect(call[i + 1]).toMatch(/^ygg-probe-[0-9a-f]+:\/app(:ro)?$/);
        if (arg === "-e") expect(call[i + 1]).toBe("HOME=/tmp");
      }
    }
    const order = docker.calls.map((c) => c.slice(2, 4).join(" "));
    expect(order.indexOf("rm -f")).toBeLessThan(order.indexOf("volume rm"));
    expect(existsSync(join(dataDir, "sandbox-probe-pending"))).toBe(false);
  });

  it("never uses an engine on another machine, or one for Windows containers", async () => {
    for (const docker of [fakeDocker({ host: "tcp://10.0.0.5:2375" }), fakeDocker({ host: "ssh://me@server" }), fakeDocker({ os: "windows" })]) {
      expect(await probe(docker)).toEqual({ status: "failed", reason: "dockerUnavailable" });
      expect(docker.calls.some((c) => c.includes("run"))).toBe(false);
    }
  });

  it("tells apart no Docker, little disk and a failed download", async () => {
    const none: DockerCli = { run: async () => ({ code: null, stdout: "", stderr: "", missing: true }), start: () => { throw new Error("no"); } };
    expect(await probe(none)).toEqual({ status: "failed", reason: "noDocker" });
    expect(await probe(fakeDocker(), { freeBytes: () => 1024 })).toEqual({ status: "failed", reason: "noSpace" });
    expect(await probe(fakeDocker({ install: { code: 1, stderr: "npm error 404" } }))).toEqual({ status: "failed", reason: "download" });
    const refused = fakeDocker({ install: { code: 1, stderr: "npm error code EALLOWREMOTE" } });
    expect(await probe(refused)).toEqual({ status: "failed", reason: "needsBuild" });
    expect(refused.calls.some((c) => c.includes("-i"))).toBe(false);
  });

  it("gives up on a program that exits, stays silent or floods", async () => {
    expect(await probe(fakeDocker({ program: "exits" }))).toEqual({ status: "failed", reason: "didNotStart" });
    expect(await probe(fakeDocker({ program: "silent" }), { runTimeoutMs: 50 })).toEqual({ status: "failed", reason: "didNotStart" });
    expect(await probe(fakeDocker({ program: "huge" }))).toEqual({ status: "failed", reason: "tooBig" });
  });

  it("runs one trial at a time", async () => {
    const first = probe(fakeDocker());
    expect(await probe(fakeDocker())).toEqual({ status: "failed", reason: "busy" });
    expect((await first).status).toBe("ok");
  });
});

describe("sweepSandbox", () => {
  const leftovers = (calls: string[][]): DockerCli => ({
    async run(args) {
      calls.push(args);
      const ok = (stdout = ""): DockerResult => ({ code: 0, stdout, stderr: "" });
      if (args[0] === "context") return ok("unix:///s");
      const rest = args.slice(2);
      if (rest[0] === "info") return ok("linux");
      // One left by a copy of the app that is gone, one of a copy still open (this test's parent).
      if (rest[0] === "ps") return ok(`old-run 999999999\nbusy-run ${process.ppid}\n`);
      if (rest[0] === "volume" && rest[1] === "ls") return ok("old-vol 999999999\n");
      if (rest[0] === "volume" && rest[1] === "inspect") return { code: 1, stdout: "", stderr: "" };
      return ok();
    },
    start: () => {
      throw new Error("unused");
    },
  });

  it("does not touch Docker without an unfinished trial", async () => {
    const calls: string[][] = [];
    await sweepSandbox({ dataDir, docker: leftovers(calls) });
    expect(calls).toEqual([]);
  });

  it("removes what a closed app left and keeps what an open one is using", async () => {
    writeFileSync(join(dataDir, "sandbox-probe-pending"), "");
    const calls: string[][] = [];
    await sweepSandbox({ dataDir, docker: leftovers(calls) });
    expect(calls).toContainEqual(["-H", "unix:///s", "rm", "-f", "old-run"]);
    expect(calls).toContainEqual(["-H", "unix:///s", "volume", "rm", "-f", "old-vol"]);
    expect(existsSync(join(dataDir, "sandbox-probe-pending"))).toBe(true);
  });
});
