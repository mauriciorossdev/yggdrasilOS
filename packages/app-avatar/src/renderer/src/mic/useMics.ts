import { useEffect, useState } from "react";

/** The microphones there are. Their names are only readable once one has been opened: pass `opened`. */
export function useMics(opened: boolean): MediaDeviceInfo[] {
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    const list = () =>
      void navigator.mediaDevices
        .enumerateDevices()
        .then((devices) => setMics(devices.filter((d) => d.kind === "audioinput" && d.deviceId !== "default")));
    list();
    navigator.mediaDevices.addEventListener("devicechange", list);
    return () => navigator.mediaDevices.removeEventListener("devicechange", list);
  }, [opened]);
  return mics;
}
