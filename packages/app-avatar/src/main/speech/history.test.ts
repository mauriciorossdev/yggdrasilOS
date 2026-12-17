import { describe, expect, it } from "vitest";
import { AudioHistory } from "./history.js";
import { wavSamples } from "./wav.js";

describe("AudioHistory", () => {
  it("slices by position since the last clear, across the wrap", () => {
    const history = new AudioHistory(4);
    history.push(Float32Array.from([1, 2, 3]));
    history.push(Float32Array.from([4, 5, 6]));
    expect([...history.slice(3, 6)]).toEqual([4, 5, 6]);
    expect([...history.slice(-10, 4)]).toEqual([3, 4]); // 1 and 2 are gone
    history.clear();
    history.push(Float32Array.from([7]));
    expect([...history.slice(0, 5)]).toEqual([7]);
  });
});

describe("wavSamples", () => {
  it("reads the data chunk of a PCM16 WAV", () => {
    const wav = Buffer.alloc(48);
    wav.write("RIFF", 0);
    wav.write("WAVE", 8);
    wav.write("data", 36);
    wav.writeUInt32LE(4, 40);
    wav.writeInt16LE(16384, 44);
    wav.writeInt16LE(-32768, 46);
    expect([...wavSamples(wav)]).toEqual([0.5, -1]);
  });
});
