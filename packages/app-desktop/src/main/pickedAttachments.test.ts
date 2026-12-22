import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { classifyPickedPaths, readExternalAttachment } from "./pickedAttachments.js";

const kinds: Record<string, "file" | "directory"> = {
  "/p/proj": "directory",
  "/p/proj/README.md": "file",
  "/p/proj/src": "directory",
  "/p/proj/..notes": "file",
  "/p/other/x.txt": "file",
  "/p/proj-old/a.txt": "file",
  "/p/proj/../secret": "file",
};
const kindOf = async (path: string) => kinds[path] ?? null;

describe("classifyPickedPaths", () => {
  it("turns paths inside the project into project-relative attachments with their type", async () => {
    const res = await classifyPickedPaths("/p/proj", ["/p/proj/README.md", "/p/proj/src", "/p/proj/..notes"], kindOf);
    expect(res).toEqual([
      { relativePath: "README.md", type: "file" },
      { relativePath: "src", type: "directory" },
      { relativePath: "..notes", type: "file" },
    ]);
  });

  it("attaches what is outside the project by its absolute path", async () => {
    const res = await classifyPickedPaths("/p/proj", ["/p/other/x.txt", "/p/proj/../secret", "/p/proj-old/a.txt", "/p/proj"], kindOf);
    expect(res).toEqual([
      { relativePath: "/p/other/x.txt", type: "file", external: true },
      { relativePath: "/p/secret", type: "file", external: true },
      { relativePath: "/p/proj-old/a.txt", type: "file", external: true },
      { relativePath: "/p/proj", type: "directory", external: true },
    ]);
  });

  it("skips paths that vanished", async () => {
    expect(await classifyPickedPaths("/p/proj", ["/p/proj/gone.txt"], kindOf)).toEqual([]);
  });
});

describe("readExternalAttachment", () => {
  let dir = "";
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "ygg-attach-"));
    await writeFile(join(dir, "notes.txt"), "hello");
    await writeFile(join(dir, "long.txt"), "x".repeat(60_000));
    await writeFile(join(dir, "pic.png"), Buffer.from([0x89, 0x50, 0, 1]));
    await writeFile(join(dir, "blob"), Buffer.from([1, 0, 2]));
    await mkdir(join(dir, "sub"));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("inlines a text file under its absolute path", async () => {
    const block = await readExternalAttachment(join(dir, "notes.txt"));
    expect(block).toContain("notes.txt ---\nhello");
  });

  it("caps long files", async () => {
    const block = await readExternalAttachment(join(dir, "long.txt"));
    expect(block.endsWith("\n[...truncated]")).toBe(true);
    expect(block.length).toBeLessThan(51_000);
  });

  it("says where a binary file is instead of inlining its bytes", async () => {
    for (const name of ["pic.png", "blob"]) {
      expect(await readExternalAttachment(join(dir, name))).toContain("was not inlined");
    }
  });

  it("lists a folder", async () => {
    const block = await readExternalAttachment(dir);
    expect(block).toContain("(folder)");
    expect(block).toContain("- sub/");
  });
});
