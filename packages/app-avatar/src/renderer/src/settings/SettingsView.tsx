import { applyLanguage, t, type Key } from "../i18n/index.js";
import { useEffect, useState } from "react";
import { useGateway } from "@yggdrasil/client-web";
import type {
  BrowserSettings,
  ConfigGetResult,
  
  ConfigShape,
  McpServerStatus,
  PiperSettings,
  ProviderInfo,
  SttSettings,
  TtsSettings,
  VoiceSettings,
  WhisperSettings,
} from "../types.js";
import { setSetupOpen } from "../setup/store.js";
import { applyAgent } from "./applyAgent.js";
import { GeneralSection } from "./sections/GeneralSection.js";
import { AgentSection } from "./sections/AgentSection.js";
import { ProvidersSection } from "./sections/ProvidersSection.js";
import { McpSection, buildMcpServersPatch } from "./sections/McpSection.js";
import { WhisperSection } from "./sections/WhisperSection.js";
import { VoiceSection } from "./sections/VoiceSection.js";
import { HandsFreeSection } from "./sections/HandsFreeSection.js";
import { BrowserSection } from "./sections/BrowserSection.js";

type Section = "general" | "agent" | "providers" | "mcp" | "whisper" | "voice" | "handsfree" | "browser";

const SECTIONS: Array<{ id: Section; label: Key }> = [
  { id: "general", label: "settings.general" },
  { id: "agent", label: "settings.agent" },
  { id: "providers", label: "settings.providers" },
  { id: "mcp", label: "settings.mcp" },
  { id: "whisper", label: "settings.stt" },
  { id: "voice", label: "settings.tts" },
  { id: "handsfree", label: "handsfree.name" },
  { id: "browser", label: "settings.browser" },
];

type Props = { onClose: () => void; onTraining: (training: boolean) => void };

export function SettingsView({ onClose, onTraining }: Props) {
  const { call } = useGateway();
  const [config, setConfig] = useState<ConfigShape | null>(null);
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [mcpStatus, setMcpStatus] = useState<McpServerStatus[]>([]);
  const [whisperSettings, setWhisperSettings] = useState<WhisperSettings | null>(null);
  const [piperSettings, setPiperSettings] = useState<PiperSettings | null>(null);
  const [sttSettings, setSttSettings] = useState<SttSettings | null>(null);
  const [ttsSettings, setTtsSettings] = useState<TtsSettings | null>(null);
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings | null>(null);
  const [browserSettings, setBrowserSettings] = useState<BrowserSettings | null>(null);
  const [section, setSection] = useState<Section>("general");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [apiKeyEdits, setApiKeyEdits] = useState<Record<string, string>>({});
  const [mcpSecretEdits, setMcpSecretEdits] = useState<Record<string, string>>({});

  useEffect(() => {
    (async () => {
      try {
        const [cfg, p, m, w, v, stt, tts, voice, browser] = await Promise.all([
          call<ConfigGetResult>("config.get"),
          call<{ providers: ProviderInfo[] }>("providers.list"),
          call<{ servers: McpServerStatus[] }>("mcp.status").catch(() => ({ servers: [] })),
          window.yggdrasil.whisper.getSettings(),
          window.yggdrasil.piper.getSettings(),
          window.yggdrasil.stt.getSettings(),
          window.yggdrasil.tts.getSettings(),
          window.yggdrasil.voice.getSettings(),
          window.yggdrasil.browserLayout.getSettings(),
        ]);
        setConfig(cfg.config);
        setProviders(p.providers ?? []);
        setMcpStatus(m.servers ?? []);
        setWhisperSettings(w);
        setPiperSettings(v);
        setSttSettings(stt);
        setTtsSettings(tts);
        setVoiceSettings(voice);
        setBrowserSettings(browser);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    })();
  }, [call]);

  if (!config || !whisperSettings || !piperSettings || !sttSettings || !ttsSettings || !voiceSettings || !browserSettings) {
    return (
      <div className="modal-overlay" onClick={onClose}>
        <div className="modal" onClick={(e) => e.stopPropagation()}>
          {error ? <p className="error">{error}</p> : <p className="muted">{t("common.loading")}</p>}
        </div>
      </div>
    );
  }

  const save = async () => {
    setSaved(false);
    setError(null);
    try {
      // The prompt names the speech language, so that is saved first.
      await window.yggdrasil.whisper.saveSettings(whisperSettings);
      await Promise.all([
        applyAgent(call, voiceSettings, config, apiKeyEdits, { mcpServers: buildMcpServersPatch(config, mcpSecretEdits) }),
        window.yggdrasil.piper.saveSettings(piperSettings),
        window.yggdrasil.stt.saveSettings(sttSettings),
        window.yggdrasil.tts.saveSettings(ttsSettings),
      ]);
      applyLanguage(voiceSettings.language);
      // After the config is saved: the browser server reads where to open only as it starts.
      if (await window.yggdrasil.browserLayout.saveSettings(browserSettings)) {
        await call("mcp.reconnect", { serverId: "playwright" });
      }
      setApiKeyEdits({});
      setMcpSecretEdits({});
      setSaved(true);
      const [p, m] = await Promise.all([
        call<{ providers: ProviderInfo[] }>("providers.list"),
        call<{ servers: McpServerStatus[] }>("mcp.status").catch(() => ({ servers: [] })),
      ]);
      setProviders(p.providers ?? []);
      setMcpStatus(m.servers ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal settings-view form-controls" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{t("settings.title")}</h2>
          <button type="button" className="icon-btn" onClick={onClose}>
            ✕
          </button>
        </div>

        {saved && <p className="banner">{t("settings.saved")}</p>}
        {error && <p className="error">{error}</p>}

        <div className="settings-body">
          <nav className="settings-nav">
            {SECTIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`settings-nav-item ${section === s.id ? "active" : ""}`}
                onClick={() => setSection(s.id)}
              >
                {t(s.label)}
              </button>
            ))}
          </nav>

          <div className="settings-panel">
            {section === "general" && <GeneralSection
                settings={voiceSettings}
                setSettings={setVoiceSettings}
                onSetup={() => {
                  onClose();
                  setSetupOpen(true);
                }}
              />}
            {section === "agent" && <AgentSection config={config} setConfig={setConfig} providers={providers} settings={voiceSettings} setSettings={setVoiceSettings} />}
            {section === "providers" && (
              <ProvidersSection
                config={config}
                setConfig={setConfig}
                providers={providers}
                apiKeyEdits={apiKeyEdits}
                setApiKeyEdits={setApiKeyEdits}
              />
            )}
            {section === "mcp" && (
              <McpSection
                config={config}
                setConfig={setConfig}
                mcpStatus={mcpStatus}
                mcpSecretEdits={mcpSecretEdits}
                setMcpSecretEdits={setMcpSecretEdits}
              />
            )}
            {section === "whisper" && (
              <WhisperSection
                settings={whisperSettings}
                setSettings={setWhisperSettings}
                sttSettings={sttSettings}
                setSttSettings={setSttSettings}
              />
            )}
            {section === "browser" && <BrowserSection settings={browserSettings} setSettings={setBrowserSettings} />}
            {section === "handsfree" && <HandsFreeSection
                settings={voiceSettings}
                setSettings={setVoiceSettings}
                onTraining={onTraining}
              />}
            {section === "voice" && (
              <VoiceSection
                settings={piperSettings}
                setSettings={setPiperSettings}
                ttsSettings={ttsSettings}
                setTtsSettings={setTtsSettings}
              />
            )}
          </div>
        </div>

        <div className="agent-form-actions">
          <button type="button" onClick={onClose}>
            {t("common.close")}
          </button>
          <button type="button" onClick={() => void save()}>
            {t("settings.save")}
          </button>
        </div>
      </div>
    </div>
  );
}
