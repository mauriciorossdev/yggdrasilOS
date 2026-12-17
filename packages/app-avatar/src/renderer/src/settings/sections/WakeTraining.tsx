import { t, useI18n } from "../../i18n/index.js";
import { useEffect, useRef, useState } from "react";
import { MicSelect } from "../../mic/MicSelect.js";
import type { VoiceSettings } from "../../types.js";
import { enroll, NAME_SAMPLES, SENTENCES, type Enrollment } from "../../voice/enrollment.js";
import { useHandsFree } from "../../voice/useHandsFree.js";

type Props = {
  settings: VoiceSettings;
  setSettings: (settings: VoiceSettings) => void;
  modelReady: boolean;
  /** Told so that the chat's microphone stays out of the way; not needed where there is no chat. */
  onTraining?: (training: boolean) => void;
  /** Where the microphone was already picked. */
  hideMic?: boolean;
};

type Step = "idle" | "name" | "sentences" | "done";

const NEVER_SPEAKING = { current: false };

/** The microphone to use, and teaching the app how the user says its name. */
export function WakeTraining({ settings, setSettings, modelReady, onTraining, hideMic }: Props) {
  const { language } = useI18n();
  const [step, setStep] = useState<Step>("idle");
  const [samples, setSamples] = useState<string[]>([]);
  const [sentences, setSentences] = useState<string[]>([]);
  const [result, setResult] = useState<Enrollment | null>(null);
  const meter = useRef<HTMLMeterElement>(null);
  const listening = step === "name" || step === "sentences";

  const speech = useHandsFree(
    listening,
    NEVER_SPEAKING,
    (text) => {
      if (step === "name") {
        const next = [...samples, text];
        setSamples(next);
        if (next.length >= NAME_SAMPLES) setStep("sentences");
      } else setSentences((heard) => [...heard, text]);
    },
    // A meter moves ten times a second: set it directly rather than render for each block.
    { micId: settings.micId, onLevel: (peak) => meter.current && (meter.current.value = Math.sqrt(peak)) },
  );

  useEffect(() => {
    onTraining?.(listening);
    return () => onTraining?.(false);
  }, [listening, onTraining]);

  const start = () => {
    setSamples([]);
    setSentences([]);
    setResult(null);
    setStep("name");
  };

  const finish = () => {
    const enrollment = enroll(settings.wakePhrase, samples, sentences);
    setResult(enrollment);
    setSettings({ ...settings, wakeVariants: enrollment.variants });
    setStep("done");
  };

  return (
    <div className="wake-training">
      {!hideMic && <MicSelect value={settings.micId} onChange={(micId) => setSettings({ ...settings, micId })} opened={speech.listening} />}

      {!listening && (
        <button type="button" disabled={!modelReady || !settings.wakePhrase.trim()} onClick={start}>
          {t("wake.train")}
        </button>
      )}
      {!listening && settings.wakeVariants.length > 0 && (
        <p className="muted">
          {t("wake.also", { variants: settings.wakeVariants.join(", ") })}{" "}
          <button type="button" onClick={() => setSettings({ ...settings, wakeVariants: [] })}>
            {t("wake.forget")}
          </button>
        </p>
      )}

      {listening && (
        <>
          <meter ref={meter} min={0} max={1} value={0} aria-label={t("wake.level")} />
          {!speech.listening && <p className="muted">{t("wake.startingMic")}</p>}
          {step === "name" ? (
            <p>
              {t("wake.sayName", { name: settings.wakePhrase, done: samples.length, total: NAME_SAMPLES })}
            </p>
          ) : (
            <>
              <p>{t("wake.readThese")}</p>
              <ul>
                {SENTENCES[language].map((sentence) => (
                  <li key={sentence}>{sentence}</li>
                ))}
              </ul>
              <p className="muted">{t("wake.heard", { count: sentences.length })}</p>
              <button type="button" disabled={sentences.length === 0} onClick={finish}>
                {t("wake.finish")}
              </button>
            </>
          )}
          {(step === "name" ? samples : sentences).length > 0 && (
            <p className="muted">{t("wake.lastHeard", { text: (step === "name" ? samples : sentences).at(-1) ?? "" })}</p>
          )}
          <button type="button" onClick={() => setStep("idle")}>
            {t("common.cancel")}
          </button>
        </>
      )}

      {speech.warning && <p className="error">⚠ {speech.warning}</p>}
      {speech.error && <p className="error">⚠ {speech.error}</p>}

      {step === "done" && result && (
        <>
          <p>
            {t("wake.result", { before: result.before, after: result.after, total: samples.length })}
          </p>
          {result.rejected.length > 0 && (
            <p className="muted">{t("wake.rejected", { variants: result.rejected.join(", ") })}</p>
          )}
          {(result.phraseInSentences || result.after < samples.length / 2) && (
            <p className="error">⚠ {t("wake.hard")}</p>
          )}
        </>
      )}
    </div>
  );
}
