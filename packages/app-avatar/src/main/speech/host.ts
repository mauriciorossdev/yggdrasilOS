import { join } from "node:path";
import { ipcMain, systemPreferences, utilityProcess, type UtilityProcess, type WebContents } from "electron";
import { downloadSpeechModels, speechModelsReady } from "./models.js";
import { tr } from "../language.js";
import type { SpeechRequest, SpeechResponse } from "./protocol.js";
import { wavSamples } from "./wav.js";
import { logError, logEvent } from "../sessionLog.js";

let worker: UtilityProcess | null = null;
let listener: WebContents | null = null;
let ready: Promise<void> | null = null;
let nextId = 0;
const waiting = new Map<number, { resolve: (text: string) => void; reject: (err: Error) => void }>();
let onReady: { resolve: () => void; reject: (err: Error) => void } | null = null;

function post(message: SpeechRequest): void {
  worker?.postMessage(message);
}

function fail(err: Error): void {
  onReady?.reject(err);
  onReady = null;
  for (const request of waiting.values()) request.reject(err);
  waiting.clear();
}

export function stopSpeech(): void {
  worker?.kill();
  worker = null;
  ready = null;
}

/** Starts the speech process and loads the models, once. */
function start(dir: string): Promise<void> {
  if (ready) return ready;
  ready = new Promise<void>((resolve, reject) => {
    onReady = { resolve, reject };
    const child = utilityProcess.fork(join(import.meta.dirname, "speechWorker.js"));
    worker = child;
    child.on("message", (message: SpeechResponse) => {
      if (message.type === "ready") {
        logEvent("speech.ready");
        onReady?.resolve();
        onReady = null;
      } else if (message.type === "segment") {
        listener?.send("speech:segment", { text: message.text, epoch: message.epoch });
      } else if (message.type === "result") {
        waiting.get(message.id)?.resolve(message.text);
        waiting.delete(message.id);
      } else {
        logError("speech.failed", new Error(message.message));
        const request = message.id === undefined ? undefined : waiting.get(message.id);
        if (request) {
          waiting.delete(message.id!);
          request.reject(new Error(message.message));
        } else fail(new Error(message.message));
      }
    });
    child.on("exit", (code) => {
      if (worker !== child) return;
      worker = null;
      ready = null;
      fail(new Error(`Speech process exited with code ${code}`));
      listener?.send("speech:stopped");
    });
    post({ type: "load", dir });
  });
  ready.catch(() => stopSpeech());
  return ready;
}

export function registerSpeechIpc(userDataDir: string): void {
  const dir = join(userDataDir, "speech");

  ipcMain.handle("speech:modelsReady", () => speechModelsReady(dir));

  // The wizard and Settings may both ask: a second download would write over the first.
  let downloading: Promise<void> | null = null;
  ipcMain.handle("speech:download", (event) => {
    downloading ??= downloadSpeechModels(dir, (fraction) => event.sender.send("speech:downloadProgress", fraction)).finally(() => {
      downloading = null;
    });
    return downloading;
  });

  /** For hands-free listening: permission, then the process with its models. */
  ipcMain.handle("speech:listen", async (event) => {
    if (process.platform === "darwin" && !(await systemPreferences.askForMediaAccess("microphone"))) {
      throw new Error(tr("Microphone access was denied. Allow it in System Settings → Privacy & Security → Microphone.", "Se negó el acceso al micrófono. Permítelo en Ajustes del Sistema → Privacidad y seguridad → Micrófono."));
    }
    listener = event.sender;
    await start(dir);
  });

  ipcMain.on("speech:audio", (_event, samples: Float32Array) => post({ type: "audio", samples }));
  ipcMain.on("speech:reset", (_event, epoch: number) => post({ type: "reset", epoch }));

  ipcMain.handle("speech:transcribe", async (_event, audio: ArrayBuffer): Promise<string> => {
    if (!(await speechModelsReady(dir))) {
      throw new Error(tr("The speech model isn't downloaded yet — get it in Settings → Hands-free.", "Falta el modelo de voz: descárgalo en Ajustes → Manos libres."));
    }
    await start(dir);
    const id = ++nextId;
    return new Promise<string>((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      post({ type: "transcribe", id, samples: wavSamples(Buffer.from(audio)) });
    });
  });
}
