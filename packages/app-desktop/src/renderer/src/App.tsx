import { useEffect, useState } from "react";
import { useGateway } from "@yggdrasil/client-web";
import { PairRequestDialog } from "./PairRequestDialog.js";
import { ChatView } from "./chat/ChatView.js";
import { TitleBar } from "./components/TitleBar.js";
import { UpdateBanner } from "./components/UpdateBanner.js";
import { TelemetryCard } from "./telemetry/TelemetryCard.js";
import { WorkspaceOverlay } from "./workspace/WorkspaceOverlay.js";
import { OnboardingGate } from "./onboarding/OnboardingGate.js";
import { useI18n } from "./i18n/index.js";
import { failConnect, markConnected } from "./boot/bootStore.js";

export function App() {
  const { t } = useI18n();
  const { connected, authenticated, connect } = useGateway();
  const [error, setError] = useState<string | null>(null);
  // Once the first handshake has succeeded, ChatView stays mounted through
  // any later drop (client-web auto-reconnects — see gateway-client.ts):
  // swapping back to the "Connecting…" screen would unmount every terminal
  // pane, open document tab and chat draft for what's usually a sub-second
  // blip (Electron dropping the loopback socket across a macOS sleep/wake).
  const [everReady, setEverReady] = useState(false);
  const ready = connected && authenticated;

  useEffect(() => {
    connect().catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
      failConnect(message); // the boot screen shows it, with Retry
    });
  }, [connect]);

  useEffect(() => {
    if (!ready) return;
    setEverReady(true);
    markConnected(); // the boot screen hands over
  }, [ready]);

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

  // First connection: the boot screen (boot/BootScreen.tsx) covers the window and shows the progress.
  if (!ready && !everReady) return <div className="app-shell" />;

  return (
    <div className="app-shell">
      <TitleBar />
      {!ready && <div className="gateway-reconnect-banner">{t("app.reconnecting")}</div>}
      <UpdateBanner />
      <TelemetryCard />
      <ChatView />
      <WorkspaceOverlay />
      <OnboardingGate />
      <PairRequestDialog />
    </div>
  );
}
