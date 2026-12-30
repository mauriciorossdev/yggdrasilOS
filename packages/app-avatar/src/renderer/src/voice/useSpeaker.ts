import { useCallback, useRef, useState } from "react";
import type { PiperSettings, TtsSettings } from "../types.js";
import type { VoiceLanguage } from "./approval.js";
import { SpeechQueue, type QueueOptions } from "./speechQueue.js";

type SpeakOptions = {
  /** Say it even with "read replies aloud" off: a question has to be heard. */
  force?: boolean;
} & QueueOptions;

function systemVoice(name: string, language: VoiceLanguage): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis.getVoices();
  return (
    voices.find((v) => v.name === name && v.lang.startsWith(language)) ??
    voices.find((v) => v.lang.startsWith(language) && v.default) ??
    // macOS also lists novelty voices per language; these are the plain ones.
    voices.find((v) => v.lang.startsWith(language) && /paulina|m[oó]nica|samantha|daniel/i.test(v.name)) ??
    voices.find((v) => v.lang.startsWith(language))
  );
}

export function useSpeaker(language: VoiceLanguage) {
  const [settings, setSettings] = useState<PiperSettings | null>(null);
  const [ttsSettings, setTtsSettings] = useState<TtsSettings | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Read by the microphone to stay deaf while the app talks, without waiting for a render. */
  const speakingRef = useRef(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  /** Ends the utterance in progress and settles its promise. */
  const endRef = useRef<(() => void) | null>(null);
  const turnRef = useRef(0);

  const loadSettings = useCallback(async () => {
    const [piper, tts] = await Promise.all([window.yggdrasil.piper.getSettings(), window.yggdrasil.tts.getSettings()]);
    setSettings(piper);
    setTtsSettings(tts);
  }, []);

  const interrupt = useCallback(() => {
    turnRef.current++;
    endRef.current?.();
  }, []);

  /** Plays one utterance; `end` runs once, whether it finished, failed or was cut off. */
  const playing = useCallback((start: (end: () => void) => () => void): Promise<void> => {
    return new Promise<void>((resolve) => {
      let cancel = () => {};
      const end = () => {
        if (endRef.current !== end) return;
        endRef.current = null;
        cancel();
        audioRef.current = null;
        speakingRef.current = false;
        setIsSpeaking(false);
        setIsPaused(false);
        resolve();
      };
      endRef.current = end;
      speakingRef.current = true;
      setIsSpeaking(true);
      setIsPaused(false);
      cancel = start(end);
    });
  }, []);

  const speakSystem = useCallback(
    (text: string) =>
      playing((end) => {
        const utterance = new SpeechSynthesisUtterance(text);
        const voice = systemVoice(ttsSettings?.systemVoice ?? "", language);
        if (voice) utterance.voice = voice;
        utterance.lang = voice?.lang ?? (language === "es" ? "es-ES" : "en-US");
        utterance.onend = end;
        utterance.onerror = end;
        window.speechSynthesis.speak(utterance);
        // Chromium sometimes never fires onend: don't leave the microphone deaf.
        const guard = setTimeout(end, 5_000 + text.length * 120);
        return () => {
          clearTimeout(guard);
          utterance.onend = null;
          utterance.onerror = null;
          window.speechSynthesis.cancel();
        };
      }),
    [playing, ttsSettings?.systemVoice, language],
  );

  const playNow = useCallback(
    async (text: string, options: SpeakOptions): Promise<void> => {
      if (!text.trim() || (!options.force && settings && !settings.enabled)) return;
      // Never two voices at once.
      interrupt();
      const turn = turnRef.current;
      setError(null);

      const source = ttsSettings?.source ?? "system";
      const usable =
        source === "cloud"
          ? !!ttsSettings?.cloud.apiKey.trim()
          : source === "local" && !!settings?.binaryPath;
      if (!usable) return speakSystem(text);

      try {
        const { audio: bytes, mimeType } =
          source === "cloud"
            ? await window.yggdrasil.tts.synthesizeCloud(text, ttsSettings!.cloud)
            : { audio: await window.yggdrasil.piper.synthesize(text, settings!), mimeType: "audio/wav" };
        if (turn !== turnRef.current) return;
        const url = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
        let failed = false;
        await playing((end) => {
          const audio = new Audio(url);
          audioRef.current = audio;
          audio.onended = end;
          const fail = () => {
            failed = true;
            end();
          };
          audio.onerror = fail;
          void audio.play().catch(fail);
          return () => {
            audio.pause();
            URL.revokeObjectURL(url);
          };
        });
        if (failed) await speakSystem(text);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        // The chosen voice failing must not leave the user without an answer.
        if (turn === turnRef.current) await speakSystem(text);
      }
    },
    [settings, ttsSettings, interrupt, playing, speakSystem],
  );

  // The queue outlives renders: it plays with whatever settings are current when a turn comes.
  const playRef = useRef(playNow);
  playRef.current = playNow;
  const [queue] = useState(() => new SpeechQueue());

  const speak = useCallback(
    (text: string, { force, droppable, wanted }: SpeakOptions = {}): Promise<void> => {
      return queue.add(() => playRef.current(text, { force }), { droppable, wanted });
    },
    [queue],
  );

  /** Silence: the words playing and the ones waiting. */
  const stop = useCallback(() => {
    queue.clear();
    interrupt();
  }, [queue, interrupt]);

  const pause = useCallback(() => {
    if (audioRef.current) audioRef.current.pause();
    else window.speechSynthesis.pause();
    setIsPaused(true);
  }, []);

  const resume = useCallback(() => {
    if (audioRef.current) void audioRef.current.play();
    else window.speechSynthesis.resume();
    setIsPaused(false);
  }, []);

  return { loadSettings, isSpeaking, isPaused, speakingRef, error, speak, pause, resume, stop };
}
