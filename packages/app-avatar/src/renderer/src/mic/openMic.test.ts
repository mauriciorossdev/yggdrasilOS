import { afterEach, describe, expect, it, vi } from "vitest";
import { openMic } from "./openMic.js";

afterEach(() => vi.unstubAllGlobals());

function browser(offersAll: boolean) {
  const asked: MediaTrackConstraints[] = [];
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: async ({ audio }: { audio: MediaTrackConstraints }) => {
        asked.push(audio);
        if (!offersAll && typeof audio.echoCancellation === "object") throw new Error("OverconstrainedError");
        return "stream";
      },
    },
  });
  return asked;
}

describe("openMic", () => {
  it("asks to cancel everything the computer plays", async () => {
    const asked = browser(true);
    await expect(openMic()).resolves.toBe("stream");
    expect(asked.map((a) => a.echoCancellation)).toEqual([{ exact: "all" }]);
  });

  it("uses the default cancellation where that isn't offered, on the same device", async () => {
    const asked = browser(false);
    await expect(openMic({ deviceId: { exact: "usb" } })).resolves.toBe("stream");
    expect(asked.at(-1)).toMatchObject({ echoCancellation: true, deviceId: { exact: "usb" } });
  });
});
