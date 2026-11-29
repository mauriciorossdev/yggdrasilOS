import { useEffect, useState, useSyncExternalStore } from "react";
import { useGateway } from "@yggdrasil/client-web";
import { useI18n } from "../../i18n/index.js";
import { Button } from "../../ui/index.js";
import { SettingsGroup } from "../layout.js";
import { GithubConnector } from "./GithubConnector.js";
import { googleConsentFlow } from "./googleConsentFlow.js";

type GoogleStatus = { connected: boolean; configured?: boolean; scopes?: string[]; connectedAt?: number };

// An immediate action (opens a browser, waits for Google to send the user back), not
// something to queue behind SettingsView's batched Save. The wait lives in
// googleConsentFlow.ts so it outlasts this section.
export function ConnectorsSection() {
  const { t } = useI18n();
  const { call } = useGateway();
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [redirectUri, setRedirectUri] = useState("");
  const flow = useSyncExternalStore(googleConsentFlow.subscribe, googleConsentFlow.get);
  const connecting = flow.phase === "starting" || flow.phase === "waiting";
  // No OAuth client in the gateway's environment: there is nothing to connect with.
  const disabled = status?.configured === false;

  const loadStatus = async () => {
    try {
      const res = await call<GoogleStatus>("connectors.google.status");
      setStatus(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void window.yggdrasil.connectors.googleRedirectUri().then(setRedirectUri);
  }, []);

  useEffect(() => {
    void loadStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow.phase === "connected"]);

  const connect = () => {
    setError(null);
    void googleConsentFlow.start(call, window.yggdrasil.connectors, (url) => window.open(url));
  };

  const flowError = flow.phase === "failed" ? flow.error : null;

  return (
    <>
      <p className="set-group-intro settings-lead">{t("set.connectors.intro")}</p>
      {(error ?? flowError) && <p className="error">{error ?? flowError}</p>}

      <SettingsGroup title="Google">
        <div className="set-row">
          <div className="set-row-text">
            <p className="set-hint">
              {status === null && t("set.connectors.loading")}
              {disabled && t("set.connectors.googleDisabled")}
              {status && !disabled && !status.connected && t("set.connectors.notConnected")}
              {!disabled && status?.connected &&
                t("set.connectors.googleStatus", {
                  since: status.connectedAt ? t("set.connectors.since", { date: new Date(status.connectedAt).toLocaleDateString() }) : "",
                  scopes: (status.scopes ?? []).join(", ") || "—",
                })}
            </p>
          </div>
          <Button onClick={connect} disabled={connecting || disabled}>
            {connecting ? t("set.connectors.waiting") : status?.connected ? t("set.connectors.reconnect") : t("set.connectors.connect")}
          </Button>
        </div>
        {flow.phase === "waiting" && (
          <div className="set-block">
            <div className="set-line">
              <Button size="sm" variant="ghost" onClick={() => void googleConsentFlow.cancel(window.yggdrasil.connectors)}>
                {t("set.connectors.githubCancel")}
              </Button>
            </div>
          </div>
        )}
        {redirectUri && !disabled && (
          <p className="set-block muted">{t("set.connectors.googleRedirect", { uri: redirectUri })}</p>
        )}
      </SettingsGroup>

      <GithubConnector />
    </>
  );
}
