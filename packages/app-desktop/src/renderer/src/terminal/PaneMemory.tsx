import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { InformationCircleIcon } from "@heroicons/react/20/solid";
import { useI18n } from "../i18n/index.js";

type PaneMem = Awaited<ReturnType<typeof window.yggdrasil.terminals.memory>>;

function formatBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  return `${Math.round(n / 1024 ** 2)} MB`;
}

/** Floating RAM tooltip for a pane at `pos`; polls the pane's process tree every 2s while mounted. */
export function PaneMemoryTooltip({ paneId, pos }: { paneId: string; pos: { x: number; y: number } }) {
  const { t } = useI18n();
  const [mem, setMem] = useState<PaneMem | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    const load = () =>
      void window.yggdrasil.terminals.memory(paneId).then((m) => alive && setMem(m ?? null)).catch(() => alive && setMem(null));
    load();
    const timer = setInterval(load, 2000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [paneId]);
  return createPortal(
    <div className="pane-mem-tooltip" style={{ left: pos.x, top: pos.y }} role="tooltip">
      <strong>{t("term.pane.memTitle")}</strong>
      {mem === undefined ? (
        <div>…</div>
      ) : mem === null ? (
        <div>{t("term.pane.memUnavailable")}</div>
      ) : (
        <>
          <div className="pane-mem-total">{formatBytes(mem.rssBytes)}</div>
          <div className="pane-mem-hint">{t("term.pane.memHint")}</div>
          <div className="pane-mem-sub">
            {t("term.pane.memProcesses")}: {mem.processCount}
          </div>
          <ul>
            {mem.processes.map((p) => (
              <li key={p.pid}>
                <span>{p.name}</span>
                <span>{formatBytes(p.rssBytes)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>,
    document.body,
  );
}

/** Info icon: hovering shows the RAM used by this pane's process tree. */
export function PaneMemoryInfo({ paneId }: { paneId: string }) {
  const { t } = useI18n();
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <button
        type="button"
        aria-label={t("term.pane.memInfo")}
        onMouseEnter={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setPos({ x: Math.max(8, r.right - 260), y: r.bottom + 6 });
        }}
        onMouseLeave={() => setPos(null)}
      >
        <InformationCircleIcon className="hero-icon" />
      </button>
      {pos && <PaneMemoryTooltip paneId={paneId} pos={pos} />}
    </>
  );
}
