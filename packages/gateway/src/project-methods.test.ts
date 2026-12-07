import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GatewayMethodHandler } from "./methods.js";
import { registerProjectMethods } from "./project-methods.js";

const methods = new Map<string, GatewayMethodHandler>();
registerProjectMethods({ register: (name, handler) => methods.set(name, handler) });

describe("cross-project reads", () => {
  let dir: string;
  let own: string;
  let registered: string;
  let outside: string;

  const call = (method: string, projectPath: string) =>
    methods.get(method)!({ projectPath, sessionKey: "k" }, { workspaceRoot: own } as never);

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ygg-projects-"));
    [own, registered, outside] = ["own", "registered", "outside"].map((name) => join(dir, name));
    for (const folder of [own, registered, outside]) {
      await mkdir(folder);
      await writeFile(join(folder, "agent-flow.json"), JSON.stringify({ nodes: [folder] }));
    }
    const file = join(dir, "projects.json");
    await writeFile(file, JSON.stringify([{ id: "p", name: "r", path: registered }]));
    process.env.YGGDRASIL_PROJECTS_FILE = file;
  });

  afterEach(async () => {
    delete process.env.YGGDRASIL_PROJECTS_FILE;
    await rm(dir, { recursive: true, force: true });
  });

  it("reads this workspace and the registered projects", async () => {
    for (const folder of [own, registered]) {
      expect(await call("projects.agentFlow.get", folder)).toEqual({ agentFlow: { nodes: [folder] } });
    }
  });

  it("answers empty for any other folder", async () => {
    for (const folder of [outside, join(registered, "..", "outside")]) {
      expect(await call("projects.agentFlow.get", folder)).toEqual({ agentFlow: null });
      expect(await call("projects.sessions.list", folder)).toEqual({ sessions: [] });
      expect(await call("projects.sessions.get", folder)).toEqual({ session: null });
    }
  });

  it("never creates a folder, also for the label an older phone sends", async () => {
    const before = process.cwd();
    process.chdir(own);
    try {
      expect(await call("projects.sessions.list", "mac · 192.168.0.2:5000")).toEqual({ sessions: [] });
      expect(await call("projects.sessions.list", registered)).toEqual({ sessions: [] });
    } finally {
      process.chdir(before);
    }
    expect(await readdir(own)).toEqual(["agent-flow.json"]);
    expect(await readdir(registered)).toEqual(["agent-flow.json"]);
  });

  it("still asks for a path", async () => {
    await expect(call("projects.sessions.list", "")).rejects.toThrow("projectPath required");
  });
});
