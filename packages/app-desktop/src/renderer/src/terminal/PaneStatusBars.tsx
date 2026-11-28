import { StopIcon } from "@heroicons/react/20/solid";
import { useI18n } from "../i18n/index.js";
import { formatElapsed, type useDictation } from "./useDictation.js";
import type { useSpeakLastResponse } from "./useSpeakLastResponse.js";

type Props = {
  cwdFallback: { missing: string; cwd: string } | undefined;
  onDismissCwdFallback: () => void;
  dictation: ReturnType<typeof useDictation>;
  speakLastResponse: ReturnType<typeof useSpeakLastResponse>;
  mobileFocused?: boolean;
};

/** What floats over the terminal: the missing-folder warning, dictation, errors and the phone overlay. */
export function PaneStatusBars({ cwdFallback, onDismissCwdFallback, dictation, speakLastResponse, mobileFocused }: Props) {
  const { t } = useI18n();
  return (
    <>
      {cwdFallback && (
        <div className="terminal-voice-bar warning" title={cwdFallback.missing}>
          <span>{t("term.pane.cwdMissing", { missing: cwdFallback.missing, cwd: cwdFallback.cwd })}</span>
          <button type="button" className="terminal-voice-stop" onClick={onDismissCwdFallback}>
            {t("term.pane.dismiss")}
          </button>
        </div>
      )}
      {dictation.phase !== "idle" && (
        <div className="terminal-voice-bar">
          <span className={`terminal-voice-dot${dictation.phase === "recording" ? "" : " idle"}`} />
          <span>{dictation.phase === "recording" ? t("term.pane.listening") : t("term.pane.transcribing")}</span>
          {dictation.phase === "recording" && (
            <>
              <span className="terminal-voice-time">{formatElapsed(dictation.elapsedMs)}</span>
              <button type="button" className="terminal-voice-stop" onClick={dictation.toggle}>
                <StopIcon className="hero-icon" />
                {t("term.pane.stop")}
              </button>
            </>
          )}
        </div>
      )}
      {dictation.error && (
        <div className="terminal-voice-bar error">
          <span>{dictation.error}</span>
          <button type="button" className="terminal-voice-stop" onClick={dictation.dismissError}>
            {t("term.pane.dismiss")}
          </button>
        </div>
      )}
      {speakLastResponse.error && (
        <div className="terminal-voice-bar error">
          <span>{speakLastResponse.error}</span>
          <button type="button" className="terminal-voice-stop" onClick={speakLastResponse.dismissError}>
            {t("term.pane.dismiss")}
          </button>
        </div>
      )}
      {mobileFocused && (
        <div className="terminal-pane-mobile-focus-overlay">
          <span>{t("term.pane.focusOnMobile")}</span>
        </div>
      )}
    </>
  );
}
