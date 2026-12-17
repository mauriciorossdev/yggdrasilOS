import { t } from "../i18n/index.js";
import { useMics } from "./useMics.js";

type Props = { value: string; onChange: (micId: string) => void; opened: boolean };

export function MicSelect({ value, onChange, opened }: Props) {
  const mics = useMics(opened);
  return (
    <label>
      {t("mic.label")}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t("mic.systemDefault")}</option>
        {mics.map((mic, i) => (
          <option key={mic.deviceId} value={mic.deviceId}>
            {mic.label || t("mic.numbered", { n: i + 1 })}
          </option>
        ))}
      </select>
    </label>
  );
}
