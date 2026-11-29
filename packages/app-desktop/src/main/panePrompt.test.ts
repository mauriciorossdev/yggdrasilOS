import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { promptToFile } from "./panePrompt.js";

const PROMPT = 'You review code.\nSay "done" & calc.exe | more > x';
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "ygg-prompt-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

it("gives claude a file instead of the text, keeping the other arguments", async () => {
  const args = promptToFile("C:\\npm\\claude.cmd", ["--model", "m", "--append-system-prompt", PROMPT, "--effort", "high"], dir, "win32");
  expect(args).toEqual(["--model", "m", "--append-system-prompt-file", expect.stringMatching(/\.md$/), "--effort", "high"]);
  expect(await readFile(args[3]!, "utf8")).toBe(PROMPT);
});

it("gives omp the path under its own flag", async () => {
  const args = promptToFile("omp", ["--append-system-prompt", PROMPT], dir, "win32");
  expect(args[0]).toBe("--append-system-prompt");
  expect(await readFile(args[1]!, "utf8")).toBe(PROMPT);
});

it("leaves other commands and prompt-less launches alone", () => {
  expect(promptToFile("copilot", ["--append-system-prompt", "x"], dir, "win32")).toEqual(["--append-system-prompt", "x"]);
  expect(promptToFile("claude", ["--model", "m"], dir, "win32")).toEqual(["--model", "m"]);
  expect(promptToFile(undefined, [], dir, "win32")).toEqual([]);
});

it("changes nothing outside Windows", () => {
  expect(promptToFile("claude", ["--append-system-prompt", PROMPT], dir, "darwin")).toEqual(["--append-system-prompt", PROMPT]);
});
