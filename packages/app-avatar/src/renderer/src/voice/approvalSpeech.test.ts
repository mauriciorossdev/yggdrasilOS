import { describe, expect, it, vi } from "vitest";
import { ApprovalVoice } from "./approvalVoice.js";
import { SpeechQueue } from "./speechQueue.js";

const tick = () => new Promise((done) => setTimeout(done));
const request = { requestId: "r1", toolName: "run_command", args: { command: "npm test" } };

/** The real approval voice speaking through the real queue, behind a notice still playing. */
async function setup() {
  const played: string[] = [];
  const ends: (() => void)[] = [];
  const queue = new SpeechQueue();
  const speak = (text: string, wanted?: () => boolean) =>
    queue.add(() => {
      played.push(text);
      return new Promise<void>((done) => ends.push(done));
    }, { wanted });
  const respond = vi.fn();
  const voice = new ApprovalVoice({ language: () => "es", speak, respond });
  void queue.add(() => {
    played.push("notice");
    return new Promise<void>((done) => ends.push(done));
  }, { droppable: true });
  voice.add(request);
  const finish = async () => {
    ends.shift()?.();
    await tick();
  };
  return { queue, voice, respond, played, finish };
}

describe("approvals behind a notice", () => {
  it("still asks after Stop, and takes no answer before asking", async () => {
    const { queue, voice, respond, played, finish } = await setup();
    queue.clear();
    voice.heard("confirmo");
    await finish();
    voice.heard("confirmo");
    expect(respond).not.toHaveBeenCalled();
    expect(played).toHaveLength(2);
    await finish();
    voice.heard("confirmo");
    expect(respond).toHaveBeenCalledWith("r1", true);
    voice.clear();
  });

  it("never asks what was already answered by a click", async () => {
    const { voice, played, finish } = await setup();
    voice.resolved("r1");
    await finish();
    expect(played).toEqual(["notice"]);
  });
});
