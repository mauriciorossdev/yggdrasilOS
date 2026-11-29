// The pieces every settings section is made of: a titled card of rows, each with its name and help on the left and its
// control on the right.

import { useId, type ReactNode } from "react";
import { Card } from "../ui/Card.js";

export function SettingsGroup({
  title,
  intro,
  aside,
  children,
}: {
  title: string;
  intro?: string;
  /** Shown at the right of the title, e.g. a status chip. */
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="set-group">
      <div className="set-group-head">
        <h3>{title}</h3>
        {aside}
      </div>
      {intro && <p className="set-group-intro">{intro}</p>}
      <Card className="set-card">{children}</Card>
    </section>
  );
}

/** `children` gets the ids that tie the control to the row's name and help. */
export function SettingRow({
  label,
  hint,
  stacked,
  children,
}: {
  label: string;
  hint?: string;
  /** The control goes under the name and takes the whole width (long text, paths). */
  stacked?: boolean;
  children: (ids: { id: string; "aria-describedby"?: string }) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="set-row" data-stacked={stacked || undefined}>
      <div className="set-row-text">
        <label htmlFor={id}>{label}</label>
        {hint && <p id={`${id}-hint`}>{hint}</p>}
      </div>
      <div className="set-row-control">{children({ id, ...(hint ? { "aria-describedby": `${id}-hint` } : {}) })}</div>
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  ...rest
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  id?: string;
  "aria-describedby"?: string;
}) {
  return (
    <button type="button" role="switch" aria-checked={checked} className="set-switch" onClick={() => onChange(!checked)} {...rest}>
      <span />
    </button>
  );
}
