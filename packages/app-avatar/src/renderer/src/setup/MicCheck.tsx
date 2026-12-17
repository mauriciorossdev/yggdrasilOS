import { useEffect, useRef, useState } from "react";
import { t } from "../i18n/index.js";
import { MicSelect } from "../mic/MicSelect.js";
import { openChosenMic } from "../mic/openMic.js";

/** Picking a microphone and seeing that it hears: a mute one would spoil the training. */
export function MicCheck({ micId, onChange }: { micId: string; onChange: (micId: string) => void }) {
  const meter = useRef<HTMLMeterElement>(null);
  const [opened, setOpened] = useState(false);
  const [problem, setProblem] = useState<"missing" | "failed" | null>(null);

  useEffect(() => {
    let stopped = false;
    let close = () => {};
    setOpened(false);
    setProblem(null);
    void openChosenMic(micId)
      .then(({ stream, missing }) => {
        const context = new AudioContext();
        const analyser = context.createAnalyser();
        context.createMediaStreamSource(stream).connect(analyser);
        const block = new Float32Array(analyser.fftSize);
        const timer = setInterval(() => {
          analyser.getFloatTimeDomainData(block);
          const peak = block.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
          if (meter.current) meter.current.value = Math.sqrt(peak);
        }, 100);
        close = () => {
          clearInterval(timer);
          stream.getTracks().forEach((track) => track.stop());
          void context.close();
        };
        if (stopped) return close();
        setOpened(true);
        setProblem(missing ? "missing" : null);
      })
      .catch(() => !stopped && setProblem("failed"));
    return () => {
      stopped = true;
      close();
    };
  }, [micId]);

  return (
    <>
      <MicSelect value={micId} onChange={onChange} opened={opened} />
      <meter ref={meter} min={0} max={1} value={0} aria-label={t("wake.level")} />
      {problem === "missing" && <p className="error">⚠ {t("mic.missing")}</p>}
      {problem === "failed" && <p className="error">⚠ {t("setup.micFailed")}</p>}
    </>
  );
}
