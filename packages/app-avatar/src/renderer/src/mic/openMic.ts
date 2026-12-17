/**
 * Opens the microphone asking to cancel everything the computer plays, so a video or another app
 * is not taken for the user ("confirm" in a video must not approve anything). The default
 * cancellation only knows what a call plays. Where it isn't offered (Linux), the default is used.
 */
/** The chosen microphone, or the default one (and `missing`) when it can't be opened. */
export async function openChosenMic(micId: string): Promise<{ stream: MediaStream; missing: boolean }> {
  if (!micId) return { stream: await openMic(), missing: false };
  try {
    return { stream: await openMic({ deviceId: { exact: micId } }), missing: false };
  } catch {
    return { stream: await openMic(), missing: true };
  }
}

export async function openMic(audio: MediaTrackConstraints = {}): Promise<MediaStream> {
  const processing = { noiseSuppression: true, autoGainControl: true, ...audio };
  try {
    // "all" is newer than the DOM types, which only know true and false.
    const echoCancellation = { exact: "all" } as unknown as ConstrainBoolean;
    return await navigator.mediaDevices.getUserMedia({ audio: { ...processing, echoCancellation } });
  } catch {
    return navigator.mediaDevices.getUserMedia({ audio: { ...processing, echoCancellation: true } });
  }
}
