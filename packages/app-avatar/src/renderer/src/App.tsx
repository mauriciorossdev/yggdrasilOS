import { t, useI18n } from "./i18n/index.js";
import { useEffect, useState } from "react";
import { useGateway } from "@yggdrasil/client-web";
import { SetupWizard } from "./setup/SetupWizard.js";
import { setSetupOpen, useSetupOpen } from "./setup/store.js";
import { ChatView } from "./chat/ChatView.js";
import { TitleBar } from "./TitleBar.js";

export function App() {
  useI18n();
  const { connected, authenticated, connect } = useGateway();
  const [error, setError] = useState<string | null>(null);
  const setupOpen = useSetupOpen();

  useEffect(() => {
    void window.yggdrasil.setup.getState().then((setup) => setup.needed && setSetupOpen(true));
  }, []);

  useEffect(() => {
    connect().catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, [connect]);

  if (error) {
    return (
      <div className="app-shell">
        <TitleBar />
        <div className="app-status">
          <p className="error">{error}</p>
        </div>
      </div>
    );
  }

  if (!connected || !authenticated) {
    return (
      <div className="app-shell">
        <TitleBar />
        <div className="app-status">
          <p>{t("app.connecting")}</p>
        </div>
      </div>
    );
  }

  // The chat is unmounted during setup, so its microphone doesn't listen to the answers.
  if (setupOpen) {
    return (
      <div className="app-shell">
        <TitleBar />
        <SetupWizard />
      </div>
    );
  }

  return <ChatView />;
}
