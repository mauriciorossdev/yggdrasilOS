import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { describeApproval, parseApprovalAnswer } from "./approval.js";
import { ANSWER_TIMEOUT_MS, ApprovalVoice } from "./approvalVoice.js";
import { afterWakePhrase } from "./wake.js";

describe("parseApprovalAnswer", () => {
  // The spellings are what Parakeet actually returned.
  it.each(["Confirmo.", "Confermo.", "Sí, adelante.", "Confirm.", "Yes, go ahead"])("approves %s", (text) => {
    expect(parseApprovalAnswer(text)).toBe("yes");
  });
  it.each(["No.", "No cancela.", "Cancela", "No, confirmo que no", "si adelante no"])("denies %s", (text) => {
    expect(parseApprovalAnswer(text)).toBe("no");
  });
  it.each(["Sí", "Silver.", "", "gracias", "claro que sí, me encanta", "no sé si confirmo"])(
    "does not approve %j",
    (text) => {
      expect(parseApprovalAnswer(text)).not.toBe("yes");
    },
  );
});

describe("describeApproval", () => {
  const request = (toolName: string, args: Record<string, unknown>, deletesFiles = false) => ({
    requestId: "1",
    toolName,
    args,
    deletesFiles,
  });

  it("reads the real command and warns when it deletes", () => {
    const text = describeApproval(request("run_command", { command: "rm -rf build" }, true), "es");
    expect(text).toContain("rm -rf build");
    expect(text).toContain("borra o reemplaza");
    expect(text).toContain("confirmo");
  });

  it("keeps both ends of a long command", () => {
    const command = `echo start ${"x".repeat(900)} && rm -rf /tmp/everything`;
    const text = describeApproval(request("run_command", { command }), "es");
    expect(text).toContain("echo start");
    expect(text).toContain("rm -rf /tmp/everything");
    expect(text).toContain("no lo leo entero");
  });

  it("names the delegated agent and the tool", () => {
    const text = describeApproval(request("coder · delete_document", { path: "a.md" }), "en");
    expect(text).toContain("The agent coder");
    expect(text).toContain("delete document with: path a.md");
  });
});

describe("afterWakePhrase", () => {
  it("returns what follows the phrase, mishearings and greetings included", () => {
    expect(afterWakePhrase("Avatar, abre el navegador", "avatar")).toBe("abre el navegador");
    expect(afterWakePhrase("Oye avatar abre el navegador.", "avatar")).toBe("abre el navegador.");
    expect(afterWakePhrase("Abatar borra eso", "avatar")).toBe("borra eso");
    expect(afterWakePhrase("Avatar.", "avatar")).toBe("");
  });
  it("ignores talk that isn't addressed to it", () => {
    expect(afterWakePhrase("vamos a comer algo", "avatar")).toBeNull();
    expect(afterWakePhrase("me gustó la película avatar", "avatar")).toBeNull();
  });
});

describe("ApprovalVoice", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup() {
    const said: string[] = [];
    const respond = vi.fn();
    let finish: (() => void) | null = null;
    const voice = new ApprovalVoice({
      language: () => "es",
      speak: (text) => {
        said.push(text);
        return new Promise<void>((resolve) => (finish = resolve));
      },
      respond,
    });
    const done = async () => {
      finish?.();
      await vi.advanceTimersByTimeAsync(0);
    };
    return { voice, said, respond, done };
  }
  const request = (requestId: string) => ({ requestId, toolName: "run_command", args: { command: `rm ${requestId}` } });

  it("ignores what it hears while still asking", async () => {
    const { voice, respond, done } = setup();
    voice.add(request("a"));
    voice.heard("confirmo");
    expect(respond).not.toHaveBeenCalled();
    await done();
    voice.heard("confirmo");
    expect(respond).toHaveBeenCalledWith("a", true);
  });

  it("asks one at a time, each with its own answer", async () => {
    const { voice, said, respond, done } = setup();
    voice.add(request("a"));
    voice.add(request("b"));
    expect(said).toHaveLength(1);
    await done();
    voice.heard("cancela");
    await done(); // "Cancelado."
    await done(); // the second question
    voice.heard("confirmo");
    expect(respond.mock.calls).toEqual([
      ["a", false],
      ["b", true],
    ]);
  });

  it("asks again once, then denies", async () => {
    const { voice, respond, done } = setup();
    voice.add(request("a"));
    await done();
    voice.heard("Silver.");
    expect(respond).not.toHaveBeenCalled();
    await done();
    voice.heard("Silver.");
    expect(respond).toHaveBeenCalledWith("a", false);
  });

  it("denies when nobody answers", async () => {
    const { voice, respond, done } = setup();
    voice.add(request("a"));
    await done();
    await vi.advanceTimersByTimeAsync(ANSWER_TIMEOUT_MS);
    expect(respond).toHaveBeenCalledWith("a", false);
  });

  it("drops a question answered by a click", async () => {
    const { voice, respond, done } = setup();
    voice.add(request("a"));
    voice.resolved("a");
    await done();
    voice.heard("confirmo");
    expect(respond).not.toHaveBeenCalled();
  });
});
