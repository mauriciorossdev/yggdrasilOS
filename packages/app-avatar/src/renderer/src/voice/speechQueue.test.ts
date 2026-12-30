import { describe, expect, it } from "vitest";
import { SpeechQueue } from "./speechQueue.js";

/** A queue whose words finish only when the test says so. */
function setup() {
  const played: string[] = [];
  const ends: (() => void)[] = [];
  const speech = new SpeechQueue();
  const queue = {
    add: (text: string, options?: Parameters<SpeechQueue["add"]>[1]) =>
      speech.add(() => {
        played.push(text);
        return new Promise<void>((done) => ends.push(done));
      }, options),
    clear: () => speech.clear(),
  };
  const finish = async () => {
    ends.shift()?.();
    await new Promise((done) => setTimeout(done));
  };
  return { queue, played, finish };
}

describe("SpeechQueue", () => {
  it("lets the notice finish before a quick answer", async () => {
    const { queue, played, finish } = setup();
    void queue.add("Let me check", { droppable: true });
    void queue.add("Done");
    expect(played).toEqual(["Let me check"]);
    await finish();
    expect(played).toEqual(["Let me check", "Done"]);
  });

  it("drops waiting notices for a newer one, never an answer", async () => {
    const { queue, played, finish } = setup();
    void queue.add("playing");
    void queue.add("answer");
    const old = queue.add("old notice", { droppable: true });
    void queue.add("new notice", { droppable: true });
    await old;
    for (let i = 0; i < 4; i++) await finish();
    expect(played).toEqual(["playing", "answer", "new notice"]);
  });

  it("forgets what is waiting when cleared", async () => {
    const { queue, played, finish } = setup();
    void queue.add("playing");
    const waiting = queue.add("answer");
    queue.clear();
    await waiting;
    await finish();
    expect(played).toEqual(["playing"]);
  });

  it("skips what is no longer wanted by the time its turn comes", async () => {
    const { queue, played, finish } = setup();
    let asked = true;
    void queue.add("notice");
    const question = queue.add("May I?", { wanted: () => asked });
    asked = false;
    await finish();
    await question;
    expect(played).toEqual(["notice"]);
  });
});
