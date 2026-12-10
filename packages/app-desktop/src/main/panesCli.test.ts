import { describe, expect, it } from "vitest";
import { panesFrom, parseCommand, resolvePane, splitWriteArgs } from "./panesCli";

const panes = [
  { id: "aaa-111", title: "Agent 1" },
  { id: "bbb-222", title: "Agent 2" },
  { id: "ccc-333", title: "Reviewer" },
  { id: "ddd-444", title: "Reviewer 2" },
];

describe("resolvePane", () => {
  it("takes an id as is", () => expect(resolvePane(panes, "bbb-222")).toBe("bbb-222"));
  it("matches a title in any case", () => expect(resolvePane(panes, "agent 2")).toBe("bbb-222"));
  it("prefers an exact title over a longer one that starts with it", () => expect(resolvePane(panes, "Reviewer")).toBe("ccc-333"));
  it("accepts an unambiguous prefix", () => expect(resolvePane(panes, "Reviewer 2")).toBe("ddd-444"));
  it("lists the panes when nothing matches", () => {
    expect(() => resolvePane(panes, "ghost")).toThrow(/no pane matches "ghost"[\s\S]*aaa-111 {2}Agent 1/);
  });
  it("refuses an ambiguous prefix", () => {
    expect(() => resolvePane(panes, "Agent")).toThrow(/matches several panes/);
  });
});

describe("parseCommand", () => {
  it("parses list", () => expect(parseCommand(["list"])).toEqual({ kind: "list" }));
  it("keeps the words after write for splitWriteArgs", () => {
    expect(parseCommand(["write", "Agent", "2", "hola"])).toEqual({ kind: "write", words: ["Agent", "2", "hola"] });
  });
  it("needs a message to write", () => expect(parseCommand(["write", "Agent"])).toHaveProperty("error"));
  it("parses read with a limit", () => expect(parseCommand(["read", "x", "500"])).toEqual({ kind: "read", target: "x", maxChars: 500 }));
  it("rejects an unknown verb", () => expect(parseCommand(["zap"])).toHaveProperty("error"));
});

describe("splitWriteArgs", () => {
  it("splits a multi-word title from the message without quotes", () => {
    expect(splitWriteArgs(panes, ["Agent", "2", "hola", "que", "tal"])).toEqual({ id: "bbb-222", text: "hola que tal" });
  });
  it("takes the longest title that matches", () => {
    expect(splitWriteArgs(panes, ["Reviewer", "2", "mira", "esto"])).toEqual({ id: "ddd-444", text: "mira esto" });
    expect(splitWriteArgs(panes, ["Reviewer", "mira", "esto"])).toEqual({ id: "ccc-333", text: "mira esto" });
  });
  it("accepts a pane id", () => {
    expect(splitWriteArgs(panes, ["aaa-111", "hola"])).toEqual({ id: "aaa-111", text: "hola" });
  });
  it("keeps a message that has quotes intact", () => {
    expect(splitWriteArgs(panes, ["Agent", "1", 'di "hola"'])).toEqual({ id: "aaa-111", text: 'di "hola"' });
  });
  it("fails with the pane list when the target is unknown", () => {
    expect(() => splitWriteArgs(panes, ["Ghost", "hola"])).toThrow(/no pane matches/);
  });
});

describe("panesFrom", () => {
  it("reads the { panes } object GET /panes answers", () => expect(panesFrom({ panes })).toEqual(panes));
  it("tolerates a body without panes", () => expect(panesFrom({})).toEqual([]));
});
