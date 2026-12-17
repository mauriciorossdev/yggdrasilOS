import { t } from "../i18n/index.js";
import { useEffect, useRef, useState, type RefObject } from "react";
import { openChosenMic } from "../mic/openMic.js";

/** How long after the app stops talking the microphone is still ignored (room echo). */
const ECHO_TAIL_MS = 400;

/** A microphone that sends nothing but zeros this long is muted, off or the wrong one. */
const SILENT_BLOCKS = 50;

type Options = {
  /** Microphone to use; empty is the system's default. */
  micId?: string;
  /** Loudest sample of each ~100 ms block, for a level meter. */
  onLevel?: (peak: number) => void;
};

/**
 * Keeps the microphone open while `enabled`, and hands over each utterance heard as text. Nothing
 * captured while the app is speaking reaches the recognizer.
 */
export function useHandsFree(enabled: boolean, speakingRef: RefObject<boolean>, onUtterance: (text: string) => void, options: Options = {}) {
  const micId = options.micId ?? "";
  const levelRef = useRef(options.onLevel);
  levelRef.current = options.onLevel;
  const [warning, setWarning] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const handlerRef = useRef(onUtterance);
  handlerRef.current = onUtterance;

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let context: AudioContext | null = null;
    let stream: MediaStream | null = null;
    let epoch = 0;
    let deaf = false;
    let quietSince = 0;
    let silent = 0;
    let missing = false;
    setWarning(null);

    const offSegment = window.yggdrasil.speech.onSegment((segment) => {
      if (segment.epoch === epoch && !speakingRef.current) handlerRef.current(segment.text);
    });
    const offStopped = window.yggdrasil.speech.onStopped(() => {
      setListening(false);
      setError(t("handsfree.stopped"));
    });

    const onBlock = (samples: Float32Array) => {
      let peak = 0;
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
      levelRef.current?.(peak);
      silent = peak === 0 ? silent + 1 : 0;
      if (silent === SILENT_BLOCKS) setWarning(t("mic.silent"));
      else if (silent === 0 && !missing) setWarning(null);
      const now = performance.now();
      if (speakingRef.current) {
        quietSince = now + ECHO_TAIL_MS;
        if (!deaf) window.yggdrasil.speech.reset(++epoch);
        deaf = true;
        return;
      }
      if (now < quietSince) return;
      deaf = false;
      window.yggdrasil.speech.audio(samples);
    };

    (async () => {
      try {
        setError(null);
        await window.yggdrasil.speech.listen();
        const opened = await openChosenMic(micId);
        stream = opened.stream;
        missing = opened.missing;
        if (missing && !cancelled) setWarning(t("mic.missing"));
        context = new AudioContext({ sampleRate: 16_000 });
        await context.audioWorklet.addModule("./pcm-worklet.js");
        if (cancelled) return;
        const node = new AudioWorkletNode(context, "pcm-capture");
        node.port.onmessage = (event: MessageEvent<Float32Array>) => onBlock(event.data);
        context.createMediaStreamSource(stream).connect(node);
        window.yggdrasil.speech.reset(++epoch);
        setListening(true);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (cancelled) release();
      }
    })();

    function release() {
      stream?.getTracks().forEach((track) => track.stop());
      if (context && context.state !== "closed") void context.close();
    }

    return () => {
      cancelled = true;
      offSegment();
      offStopped();
      release();
      setListening(false);
    };
  }, [enabled, speakingRef, micId]);

  return { listening, error, warning };
}
