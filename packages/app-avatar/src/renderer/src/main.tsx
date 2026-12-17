import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { GatewayProvider } from "@yggdrasil/client-web";
import { App } from "./App.js";
import { installFrameLogging } from "./logFrames.js";
import "@fontsource-variable/inter";
import "@fontsource-variable/source-serif-4";
import "@fontsource-variable/jetbrains-mono";
import "@yggdrasil/ui-kit/tokens.css";
import "@yggdrasil/ui-kit/ui.css";
import "@yggdrasil/ui-kit/components.css";
import "./styles.css";
import { applyLanguage } from "./i18n/index.js";

const root = createRoot(document.getElementById("root")!);
const gatewayUrl = window.yggdrasil.gatewayUrl;

window.addEventListener("error", (event) => {
  void window.yggdrasil.log.write("error", { message: event.message, source: event.filename, line: event.lineno });
});
window.addEventListener("unhandledrejection", (event) => {
  const reason = event.reason instanceof Error ? event.reason.message : String(event.reason);
  void window.yggdrasil.log.write("unhandledRejection", { message: reason });
});
installFrameLogging();
void window.yggdrasil.voice.getSettings().then((voice) => applyLanguage(voice.language));

if (!gatewayUrl) {
  root.render(
    <StrictMode>
      <p className="error">No gateway URL for this window.</p>
    </StrictMode>,
  );
} else {
  root.render(
    <StrictMode>
      <GatewayProvider wsUrl={gatewayUrl}>
        <App />
      </GatewayProvider>
    </StrictMode>,
  );
}
