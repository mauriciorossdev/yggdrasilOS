import { access, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { downloadFile } from "../piper.js";

/** NVIDIA Parakeet TDT 0.6b v3 (CC-BY-4.0), converted by the sherpa-onnx project, and Silero VAD. */
const PARAKEET = "https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/main";

const FILES = [
  { name: "silero_vad.onnx", url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx", mb: 1 },
  { name: "tokens.txt", url: `${PARAKEET}/tokens.txt`, mb: 0 },
  { name: "decoder.int8.onnx", url: `${PARAKEET}/decoder.int8.onnx`, mb: 12 },
  { name: "joiner.int8.onnx", url: `${PARAKEET}/joiner.int8.onnx`, mb: 6 },
  { name: "encoder.int8.onnx", url: `${PARAKEET}/encoder.int8.onnx`, mb: 653 },
];

const TOTAL_MB = FILES.reduce((sum, file) => sum + file.mb, 0);

function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

export async function speechModelsReady(dir: string): Promise<boolean> {
  for (const file of FILES) if (!(await exists(join(dir, file.name)))) return false;
  return true;
}

export async function downloadSpeechModels(dir: string, onProgress: (fraction: number) => void): Promise<void> {
  await mkdir(dir, { recursive: true });
  let done = 0;
  for (const file of FILES) {
    const dest = join(dir, file.name);
    if (!(await exists(dest))) {
      await downloadFile(file.url, dest, (fraction) => onProgress((done + fraction * file.mb) / TOTAL_MB));
    }
    done += file.mb;
    onProgress(done / TOTAL_MB);
  }
}
