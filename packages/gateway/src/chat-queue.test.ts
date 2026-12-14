import { describe, expect, it } from "vitest";
import type { SteeredMessage } from "@yggdrasil/sdk";
import { ChatQueue, type TurnControl } from "./chat-queue.js";

/** A queue whose turns end only when the test says so. */
function setup() {
  const turns: Array<{ message: string; turn: TurnControl; end(error?: Error): void }> = [];
  const events: Array<{ event: string; text?: string; items?: string[]; running?: boolean }> = [];
  const queue = new ChatQueue<null>({
    run: (_session, message, _context, turn) =>
      new Promise<void>((resolve, reject) => {
        turn.onStart();
        turns.push({ message, turn, end: (error) => (error ? reject(error) : resolve()) });
      }),
    emit: (event, p) => {
      const payload = p as { text?: string; items?: Array<{ text: string }>; running?: boolean };
      events.push({ event, text: payload.text, items: payload.items?.map((i) => i.text), running: payload.running });
    },
  });
  const waiting = () => queue.state("s").items.map((i) => i.text);
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  return { queue, turns, events, waiting, tick };
}

const add = (queue: ChatQueue<null>, text: string) => queue.add("s", { text }, null);

describe("ChatQueue", () => {
  it("runs one message at a time, in order, with edits and removals applied", async () => {
    const { queue, turns, waiting, tick } = setup();
    add(queue, "one");
    const two = add(queue, "two");
    const three = add(queue, "three");
    add(queue, "four");
    expect(turns.map((t) => t.message)).toEqual(["one"]);

    queue.update("s", two.id, "two, edited");
    queue.remove("s", three.id);
    expect(waiting()).toEqual(["two, edited", "four"]);

    turns[0]!.end();
    await tick();
    turns[1]!.end();
    await tick();
    turns[2]!.end();
    await tick();
    expect(turns.map((t) => t.message)).toEqual(["one", "two, edited", "four"]);
    expect(queue.state("s")).toMatchObject({ items: [], running: false });
  });

  it("goes on after a turn that throws, and says so", async () => {
    const { queue, turns, events, tick } = setup();
    add(queue, "one");
    add(queue, "two");
    turns[0]!.end(new Error("boom"));
    await tick();
    expect(events.some((e) => e.event === "chat.queue.failed")).toBe(true);
    expect(turns.map((t) => t.message)).toEqual(["one", "two"]);
  });

  it("send now reaches the running turn and counts once the model reads it", async () => {
    const { queue, turns, events, waiting, tick } = setup();
    add(queue, "one");
    const two = add(queue, "two");
    const inbox: SteeredMessage[] = [];
    turns[0]!.turn.steering.listen((m) => (inbox.push(m), true));

    expect(queue.sendNow("s", two.id)).toEqual({ sent: true });
    expect(waiting()).toEqual([]);
    inbox[0]!.consumed();
    expect(events.filter((e) => e.event === "chat.steered").map((e) => e.text)).toEqual(["two"]);
    turns[0]!.end();
    await tick();
    expect(turns).toHaveLength(1);
  });

  it("send now falls back to the front of the queue when the engine can't take it, or never reads it", async () => {
    const { queue, turns, waiting, tick } = setup();
    add(queue, "one");
    add(queue, "two");
    const three = add(queue, "three");
    expect(queue.sendNow("s", three.id)).toEqual({ sent: false });
    expect(waiting()).toEqual(["three", "two"]);

    turns[0]!.turn.steering.listen(() => true);
    queue.sendNow("s", queue.state("s").items[1]!.id);
    turns[0]!.end();
    await tick();
    expect(turns.map((t) => t.message)).toEqual(["one", "two"]);
    expect(waiting()).toEqual(["three"]);
  });

  it("pausing holds what waits while the running turn finishes, until resumed", async () => {
    const { queue, turns, waiting, tick } = setup();
    expect(queue.pause("s")).toBe(false);
    add(queue, "one");
    add(queue, "two");
    expect(queue.pause("s")).toBe(true);
    turns[0]!.end();
    await tick();
    add(queue, "three");
    expect(turns).toHaveLength(1);
    expect(queue.state("s")).toMatchObject({ running: false, paused: true });
    expect(waiting()).toEqual(["two", "three"]);

    // "Send now" on a held one runs just that one.
    expect(queue.sendNow("s", queue.state("s").items[1]!.id)).toEqual({ sent: true });
    turns[1]!.end();
    await tick();
    expect(turns.map((t) => t.message)).toEqual(["one", "three"]);
    expect(waiting()).toEqual(["two"]);

    queue.resume("s");
    expect(turns.map((t) => t.message)).toEqual(["one", "three", "two"]);
  });

  it("removing the last held message ends the pause", () => {
    const { queue, turns } = setup();
    add(queue, "one");
    const two = add(queue, "two");
    queue.pause("s");
    queue.remove("s", two.id);
    expect(queue.state("s")).toMatchObject({ paused: false, running: true });
    expect(turns).toHaveLength(1);
  });
});
