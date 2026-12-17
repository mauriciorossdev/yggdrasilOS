import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { completeSetup, loadSetupState, markNewInstall, parseDesktopProfile } from "./setup.js";

let dir: string;
beforeEach(async () => void (dir = await mkdtemp(join(tmpdir(), "avatar-setup-"))));
afterEach(() => rm(dir, { recursive: true, force: true }));

const needed = async () => (await loadSetupState(dir, dir)).needed;

describe("first-run setup", () => {
  it("opens on a new install until it is finished, restarts included", async () => {
    await markNewInstall(dir);
    await markNewInstall(dir);
    expect(await needed()).toBe(true);
    await completeSetup(dir);
    await markNewInstall(dir);
    expect(await needed()).toBe(false);
  });

  it("stays closed for someone who already used the app", async () => {
    await writeFile(join(dir, "yggdrasil.config.json"), "{}");
    await markNewInstall(dir);
    expect(await needed()).toBe(false);
  });

  it("takes only the language and name from the desktop's data", () => {
    expect(parseDesktopProfile('{"onboarding":{"language":"es","userName":" Ada "}}')).toEqual({ language: "es", userName: "Ada" });
    expect(parseDesktopProfile('{"onboarding":{"language":"fr","userName":3}}')).toEqual({ language: "", userName: "" });
    expect(parseDesktopProfile("not json")).toEqual({ language: "", userName: "" });
  });
});
