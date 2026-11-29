import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createVariableStore, type Cipher } from "./variables.js";

const cipher: Cipher = {
  available: () => true,
  encrypt: (v) => Buffer.from(`enc:${v}`).toString("base64"),
  decrypt: (d) => Buffer.from(d, "base64").toString().slice(4),
};

let project: string;
let data: string;
beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), "ygg-var-project-"));
  data = await mkdtemp(join(tmpdir(), "ygg-var-data-"));
  await writeFile(join(project, ".mcp.json"), JSON.stringify({ mcpServers: { s: { env: { A: "${A_KEY}", B: "${MINE}", C: "${OPT:-x}", D: "${ANTHROPIC_API_KEY}" } } } }));
});
afterEach(async () => {
  await rm(project, { recursive: true, force: true });
  await rm(data, { recursive: true, force: true });
});

const store = (over: Partial<Cipher> = {}) => createVariableStore({ file: join(data, "v.json"), cipher: { ...cipher, ...over }, env: { MINE: "from my shell" } });

it("lists what the project needs and says where each one comes from", () => {
  expect(store().list(project)).toEqual([
    { name: "ANTHROPIC_API_KEY", saved: false, inEnvironment: false, used: true, storable: false },
    { name: "A_KEY", saved: false, inEnvironment: false, used: true, storable: true },
    { name: "MINE", saved: false, inEnvironment: true, used: true, storable: true },
  ]);
});

it("keeps a saved value encrypted, gives it to this project only, and forgets it when emptied", async () => {
  const s = store();
  s.set(project, "A_KEY", "sk-secret");
  expect(await readFile(join(data, "v.json"), "utf8")).not.toContain("sk-secret");
  expect(s.envFor(project)).toEqual({ A_KEY: "sk-secret" });
  expect(s.envFor("/another")).toEqual({});
  s.set(project, "A_KEY", "");
  expect(s.envFor(project)).toEqual({});
});

it("won't save names that change the pane itself, nor anything without a keychain", () => {
  for (const name of ["PATH", "NODE_OPTIONS", "ANTHROPIC_BASE_URL", "https_proxy", "DYLD_INSERT_LIBRARIES", "bad name"]) {
    expect(() => store().set(project, name, "x")).toThrow(/can't be saved/);
  }
  expect(() => store({ available: () => false }).set(project, "A_KEY", "x")).toThrow(/keychain/);
});

it("doesn't touch the keychain to list, or to open a pane with nothing saved", () => {
  const touched = () => {
    throw new Error("keychain used");
  };
  const s = store({ available: touched, encrypt: touched, decrypt: touched });
  expect(s.list(project)).toHaveLength(3);
  expect(s.envFor(project)).toEqual({});
});
