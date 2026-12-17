/// <reference types="vite/client" />

import type {
  PiperSettings,
  PiperVoiceInfo,
  SttCloudSettings,
  SttSettings,
  TtsCloudSettings,
  TtsCloudResult,
  TtsSettings,
  VoiceSettings,
  BrowserSettings,
  WhisperBackend,
  WhisperModelName,
  WhisperSettings,
} from "./types.js";

declare global {
  interface Window {
    yggdrasil: {
      gatewayUrl: string | null;
      whisper: {
        getSettings: () => Promise<WhisperSettings>;
        saveSettings: (settings: WhisperSettings) => Promise<void>;
        pickBinary: () => Promise<string | null>;
        findBundledBinary: (backend: WhisperBackend) => Promise<string | null>;
        listModels: () => Promise<WhisperModelName[]>;
        listDownloaded: (modelsDir: string) => Promise<string[]>;
        isDownloaded: (modelsDir: string, name: string) => Promise<boolean>;
        download: (modelsDir: string, name: string) => Promise<void>;
        deleteModel: (modelsDir: string, name: string) => Promise<void>;
        transcribe: (audio: ArrayBuffer, settings: WhisperSettings) => Promise<string>;
        onDownloadProgress: (handler: (payload: { name: string; fraction: number }) => void) => () => void;
      };
      stt: {
        getSettings: () => Promise<SttSettings>;
        saveSettings: (settings: SttSettings) => Promise<void>;
        transcribeCloud: (audio: ArrayBuffer, settings: SttCloudSettings) => Promise<string>;
      };
      piper: {
        getSettings: () => Promise<PiperSettings>;
        saveSettings: (settings: PiperSettings) => Promise<void>;
        pickBinary: () => Promise<string | null>;
        listVoices: () => Promise<PiperVoiceInfo[]>;
        listDownloaded: (voicesDir: string) => Promise<string[]>;
        isDownloaded: (voicesDir: string, id: string) => Promise<boolean>;
        download: (voicesDir: string, id: string) => Promise<void>;
        deleteVoice: (voicesDir: string, id: string) => Promise<void>;
        synthesize: (text: string, settings: PiperSettings) => Promise<ArrayBuffer>;
        onDownloadProgress: (handler: (payload: { id: string; fraction: number }) => void) => () => void;
      };
      agent: {
        systemPrompt: () => Promise<string>;
      };
      setup: {
        getState: () => Promise<{ needed: boolean; desktop: { language: "" | "en" | "es"; userName: string } }>;
        complete: () => Promise<void>;
      };
      voice: {
        getSettings: () => Promise<VoiceSettings>;
        saveSettings: (settings: VoiceSettings) => Promise<void>;
      };
      window: {
        minimize: () => Promise<void>;
        toggleMaximize: () => Promise<void>;
        close: () => Promise<void>;
      };
      browserLayout: {
        getSettings: () => Promise<BrowserSettings>;
        saveSettings: (settings: BrowserSettings) => Promise<boolean>;
        makeRoom: () => Promise<void>;
        arrange: () => Promise<{ x: number; y: number; width: number; height: number } | null>;
      };
      speech: {
        modelsReady: () => Promise<boolean>;
        download: () => Promise<void>;
        onDownloadProgress: (handler: (fraction: number) => void) => () => void;
        listen: () => Promise<void>;
        audio: (samples: Float32Array) => void;
        reset: (epoch: number) => void;
        onSegment: (handler: (segment: { text: string; epoch: number }) => void) => () => void;
        onStopped: (handler: () => void) => () => void;
        transcribe: (audio: ArrayBuffer) => Promise<string>;
      };
      log: {
        write: (kind: string, data: Record<string, unknown>) => Promise<void>;
      };
      tts: {
        getSettings: () => Promise<TtsSettings>;
        saveSettings: (settings: TtsSettings) => Promise<void>;
        synthesizeCloud: (text: string, settings: TtsCloudSettings) => Promise<TtsCloudResult>;
      };
    };
  }
}
