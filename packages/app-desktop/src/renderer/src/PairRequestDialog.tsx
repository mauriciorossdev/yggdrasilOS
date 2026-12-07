import { useEffect, useState } from "react";
import { useGateway } from "@yggdrasil/client-web";
import { useI18n } from "./i18n/index.js";
import { Button } from "./ui/index.js";

type PairRequest = { requestId: string; code: string; name: string };

/**
 * A phone connected to this project asks for its own key (gateway device-pairing.ts). Nothing is
 * issued until the person here compares the code and accepts.
 */
export function PairRequestDialog() {
  const { t } = useI18n();
  const { call, onEvent, connected } = useGateway();
  const [queue, setQueue] = useState<PairRequest[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{ requestId: string; message: string } | null>(null);

  useEffect(
    () =>
      onEvent((ev) => {
        // The phone stopped waiting or asked again: that dialog must not cover the next one.
        if (ev.event === "devices.pair.gone") {
          const { requestId } = ev.payload as { requestId: string };
          setQueue((q) => q.filter((r) => r.requestId !== requestId));
          return;
        }
        if (ev.event !== "devices.pair.requested") return;
        const req = ev.payload as PairRequest;
        setQueue((q) => [...q.filter((r) => r.requestId !== req.requestId), req]);
      }),
    [onEvent, connected],
  );

  const current = queue[0];
  if (!current) return null;
  const error = failed?.requestId === current.requestId ? failed.message : null;
  const setError = (message: string) => setFailed({ requestId: current.requestId, message });
  const close = () => {
    setQueue((q) => q.filter((r) => r.requestId !== current.requestId));
  };

  const reject = () => {
    void call("devices.pair.complete", { requestId: current.requestId }).catch(() => {});
    close();
  };

  const accept = async () => {
    setBusy(true);
    try {
      const issued = await window.yggdrasil.phoneLink.issueDevice(current.name);
      const { delivered } = await call<{ delivered: boolean }>("devices.pair.complete", {
        requestId: current.requestId,
        key: issued.key,
        desktopId: issued.desktopId,
      });
      // The phone gave up in the meantime: that key must not stay valid.
      if (!delivered) {
        await window.yggdrasil.phoneLink.revokeDevice(issued.id);
        setError(t("set.pair.expired"));
        return;
      }
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-overlay">
      <div className="modal" role="dialog" aria-modal="true" aria-label={t("set.pair.title")}>
        <div className="modal-header">
          <h3>{t("set.pair.title")}</h3>
        </div>
        <div className="set-block">
          <p>{t("set.pair.body", { name: current.name })}</p>
          <p style={{ fontSize: 28, letterSpacing: 6, textAlign: "center" }}>
            <strong>{current.code}</strong>
          </p>
          <p className="set-hint">{t("set.pair.hint")}</p>
          {error && <p className="error">{error}</p>}
          <div className="set-line">
            <Button disabled={busy} onClick={reject}>
              {t("set.pair.reject")}
            </Button>
            <Button disabled={busy || !!error} onClick={() => void accept()}>
              {t("set.pair.accept")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
