import { useCallback, useEffect, useState } from "react";

/** Whether the speech model is installed, and its download. */
export function useSpeechModel() {
  const [ready, setReady] = useState<boolean | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void window.yggdrasil.speech.modelsReady().then(setReady);
    return window.yggdrasil.speech.onDownloadProgress(setProgress);
  }, []);

  const download = useCallback(async () => {
    setError(null);
    setProgress(0);
    try {
      await window.yggdrasil.speech.download();
      setReady(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setProgress(null);
    }
  }, []);

  return { ready, progress, error, download };
}
