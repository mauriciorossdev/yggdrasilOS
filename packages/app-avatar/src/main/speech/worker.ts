/**
 * Runs sherpa-onnx in its own process: loading the model and decoding block, and hold ~2 GB.
 * Spawned with utilityProcess; see host.ts.
 */
import { createRequire } from "node:module";
import { join } from "node:path";
import { AudioHistory } from "./history.js";
import type { SpeechRequest, SpeechResponse } from "./protocol.js";

const sherpa = createRequire(import.meta.url)("sherpa-onnx-node");

const SAMPLE_RATE = 16_000;
const WINDOW = 512;
// The detector marked the start up to ~0.7 s late in testing.
const LEAD_IN = SAMPLE_RATE;

let recognizer: any;
let vad: any;
let pending = new Float32Array(0);
let epoch = 0;
/** Where the last segment ended, so a lead-in never repeats its words. */
let heardUpTo = 0;
// Longer than the longest segment the detector emits.
const history = new AudioHistory(SAMPLE_RATE * 40);

function send(message: SpeechResponse): void {
  process.parentPort.postMessage(message);
}

function load(dir: string): void {
  recognizer = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      transducer: {
        encoder: join(dir, "encoder.int8.onnx"),
        decoder: join(dir, "decoder.int8.onnx"),
        joiner: join(dir, "joiner.int8.onnx"),
      },
      tokens: join(dir, "tokens.txt"),
      modelType: "nemo_transducer",
      numThreads: 4,
    },
  });
  vad = new sherpa.Vad(
    {
      sileroVad: {
        model: join(dir, "silero_vad.onnx"),
        // A name said on its own is over in a third of a second; with 0.5 and 0.25 it was often missed.
        threshold: 0.3,
        minSpeechDuration: 0.15,
        minSilenceDuration: 0.6,
        maxSpeechDuration: 30,
        windowSize: WINDOW,
      },
      sampleRate: SAMPLE_RATE,
      numThreads: 1,
    },
    60,
  );
}

function transcribe(samples: Float32Array): string {
  const stream = recognizer.createStream();
  stream.acceptWaveform({ sampleRate: SAMPLE_RATE, samples });
  recognizer.decode(stream);
  return recognizer.getResult(stream).text.trim();
}

function feed(chunk: Float32Array): void {
  const samples = new Float32Array(pending.length + chunk.length);
  samples.set(pending);
  samples.set(chunk, pending.length);
  let offset = 0;
  for (; offset + WINDOW <= samples.length; offset += WINDOW) {
    const window = samples.subarray(offset, offset + WINDOW);
    history.push(window);
    vad.acceptWaveform(window);
  }
  pending = samples.slice(offset);
  while (!vad.isEmpty()) {
    // Electron refuses a buffer the addon owns, so ask for a copy.
    const segment = vad.front(false);
    vad.pop();
    const end = segment.start + segment.samples.length;
    const text = transcribe(history.slice(Math.max(heardUpTo, segment.start - LEAD_IN), end));
    heardUpTo = end;
    if (text) send({ type: "segment", text, epoch });
  }
}

process.parentPort.on("message", ({ data }: { data: SpeechRequest }) => {
  try {
    if (data.type === "load") {
      if (!recognizer) load(data.dir);
      send({ type: "ready" });
    } else if (data.type === "audio") {
      if (vad) feed(data.samples);
    } else if (data.type === "reset") {
      epoch = data.epoch;
      pending = new Float32Array(0);
      vad?.reset();
      vad?.clear();
      history.clear();
      heardUpTo = 0;
    } else if (data.type === "transcribe") {
      send({ type: "result", id: data.id, text: transcribe(data.samples) });
    }
  } catch (err) {
    send({ type: "error", id: "id" in data ? data.id : undefined, message: err instanceof Error ? err.message : String(err) });
  }
});
