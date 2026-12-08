import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pathRisk } from "./path-risk.js";

let base: string;
let root: string;

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), "path-risk-"));
  root = join(base, "project");
  await mkdir(join(root, "src"), { recursive: true });
  await writeFile(join(root, "src", "a.txt"), "a");
  await writeFile(join(base, "secret.txt"), "s");
  await mkdir(join(base, "project-other"));
  await symlink(base, join(root, "way-out"), "junction");
});

afterAll(() => rm(base, { recursive: true, force: true }));

describe("pathRisk", () => {
  it("is free inside the project", () => {
    expect(pathRisk("src/a.txt", root, root)).toBe("safe");
    expect(pathRisk(".", root, root)).toBe("safe");
    expect(pathRisk(join(root, "src"), root, root)).toBe("safe");
  });

  it("judges a missing file by where it would be", () => {
    expect(pathRisk("src/missing/deep.txt", root, root)).toBe("safe");
  });

  it("needs approval outside it, however the path gets there", () => {
    for (const path of ["../secret.txt", join(base, "secret.txt"), "way-out/secret.txt", join(base, "project-other"), "..", "way-out/missing.txt", "../missing.txt"]) {
      expect(pathRisk(path, root, root), path).toBe("moderate");
    }
  });
});

describe("files that hold credentials", () => {
  it("ask even inside the project", () => {
    for (const path of [".env", ".env.local", "src/server.pem", "id_ed25519"]) {
      expect(pathRisk(path, root, root), path).toBe("destructive");
    }
    expect(pathRisk(join(homedir(), ".ssh", "config"), root, root)).toBe("destructive");
  });

  it("leaves example files free", () => {
    expect(pathRisk(".env.example", root, root)).toBe("safe");
    expect(pathRisk("environment.ts", root, root)).toBe("safe");
  });
});
