import { t } from "../../i18n/index.js";
import { useEffect, useState } from "react";
import type { PiperSettings, PiperVoiceInfo, TtsCloudProvider, TtsSettings } from "../../types.js";

type Props = {
  settings: PiperSettings;
  setSettings: (settings: PiperSettings) => void;
  ttsSettings: TtsSettings;
  setTtsSettings: (settings: TtsSettings) => void;
};

// Mirrors main/piperSettings.ts's TTS_CLOUD_PRESETS — kept in sync manually
// since main/renderer don't share modules across the Electron process boundary.
const TTS_CLOUD_PRESETS: Record<TtsCloudProvider, { baseUrl: string; model: string }> = {
  minimax: { baseUrl: "https://api.minimax.io/v1", model: "speech-2.8-turbo" },
  replicate: { baseUrl: "https://api.replicate.com/v1", model: "minimax/speech-2.8-turbo" },
  custom: { baseUrl: "", model: "" },
};

export function VoiceSection({ settings, setSettings, ttsSettings, setTtsSettings }: Props) {
  const switchCloudProvider = (provider: TtsCloudProvider) => {
    setTtsSettings({
      ...ttsSettings,
      cloud: { ...ttsSettings.cloud, provider, ...TTS_CLOUD_PRESETS[provider] },
    });
  };

  const [voices, setVoices] = useState<PiperVoiceInfo[]>([]);
  const [downloaded, setDownloaded] = useState<Set<string>>(new Set());
  const [downloadProgress, setDownloadProgress] = useState<Record<string, number>>({});
  const [downloadErrors, setDownloadErrors] = useState<Record<string, string>>({});

  const refreshDownloaded = async (voicesDir: string) => {
    const list = await window.yggdrasil.piper.listDownloaded(voicesDir);
    setDownloaded(new Set(list));
  };

  useEffect(() => {
    void window.yggdrasil.piper.listVoices().then(setVoices);
  }, []);

  useEffect(() => {
    if (settings.voicesDir) void refreshDownloaded(settings.voicesDir);
  }, [settings.voicesDir]);

  useEffect(() => {
    return window.yggdrasil.piper.onDownloadProgress(({ id, fraction }) => {
      setDownloadProgress((prev) => ({ ...prev, [id]: fraction }));
    });
  }, []);

  const pickBinary = async () => {
    const path = await window.yggdrasil.piper.pickBinary();
    if (path) setSettings({ ...settings, binaryPath: path });
  };

  const download = async (id: string) => {
    setDownloadProgress((prev) => ({ ...prev, [id]: 0 }));
    setDownloadErrors((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    try {
      await window.yggdrasil.piper.download(settings.voicesDir, id);
      await refreshDownloaded(settings.voicesDir);
    } catch (err) {
      setDownloadErrors((prev) => ({ ...prev, [id]: err instanceof Error ? err.message : String(err) }));
    } finally {
      setDownloadProgress((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }
  };

  const remove = async (id: string) => {
    await window.yggdrasil.piper.deleteVoice(settings.voicesDir, id);
    await refreshDownloaded(settings.voicesDir);
  };

  return (
    <section className="settings-section">
      <h3>{t("tts.title")}</h3>

      <label className="input-with-button">
        <input
          type="checkbox"
          checked={settings.enabled}
          onChange={(e) => setSettings({ ...settings, enabled: e.target.checked })}
          style={{ width: "auto" }}
        />
        {t("tts.readAloud")}
      </label>

      <label>
        {t("common.source")}
        <div className="input-with-button">
          <button
            type="button"
            className={ttsSettings.source === "system" ? "active" : ""}
            onClick={() => setTtsSettings({ ...ttsSettings, source: "system" })}
          >
            {t("tts.thisComputer")}
          </button>
          <button
            type="button"
            className={ttsSettings.source === "local" ? "active" : ""}
            onClick={() => setTtsSettings({ ...ttsSettings, source: "local" })}
          >
            {t("tts.piper")}
          </button>
          <button
            type="button"
            className={ttsSettings.source === "cloud" ? "active" : ""}
            onClick={() => setTtsSettings({ ...ttsSettings, source: "cloud" })}
          >
            {t("common.cloud")}
          </button>
        </div>
      </label>

      {ttsSettings.source === "system" && window.speechSynthesis.getVoices().length === 0 && (
        <p className="muted">{t("tts.noSystemVoices")}</p>
      )}

      {ttsSettings.source === "system" && (
        <label>
          {t("tts.voice")}
          <select
            value={ttsSettings.systemVoice}
            onChange={(e) => setTtsSettings({ ...ttsSettings, systemVoice: e.target.value })}
          >
            <option value="">{t("tts.auto")}</option>
            {window.speechSynthesis.getVoices().map((v) => (
              <option key={v.voiceURI} value={v.name}>
                {v.name} ({v.lang})
              </option>
            ))}
          </select>
        </label>
      )}

      {ttsSettings.source === "cloud" && (
        <>
          <label>
            {t("common.provider")}
            <select
              value={ttsSettings.cloud.provider}
              onChange={(e) => switchCloudProvider(e.target.value as TtsCloudProvider)}
            >
              <option value="minimax">MiniMax</option>
              <option value="replicate">Replicate</option>
              <option value="custom">{t("common.custom")}</option>
            </select>
          </label>
          <label>
            {t("common.baseUrl")}
            <input
              type="text"
              value={ttsSettings.cloud.baseUrl}
              onChange={(e) => setTtsSettings({ ...ttsSettings, cloud: { ...ttsSettings.cloud, baseUrl: e.target.value } })}
              placeholder="https://…"
            />
          </label>
          <label>
            {t("common.model")}
            <input
              type="text"
              value={ttsSettings.cloud.model}
              onChange={(e) => setTtsSettings({ ...ttsSettings, cloud: { ...ttsSettings.cloud, model: e.target.value } })}
              placeholder="speech-2.8-turbo"
            />
          </label>
          <label>
            {t("tts.voiceId")}
            <input
              type="text"
              value={ttsSettings.cloud.voiceId}
              onChange={(e) => setTtsSettings({ ...ttsSettings, cloud: { ...ttsSettings.cloud, voiceId: e.target.value } })}
              placeholder={t("tts.voiceIdHint")}
            />
          </label>
          <label>
            {t("common.apiKey")}
            <input
              type="password"
              value={ttsSettings.cloud.apiKey}
              onChange={(e) => setTtsSettings({ ...ttsSettings, cloud: { ...ttsSettings.cloud, apiKey: e.target.value } })}
              autoComplete="off"
            />
          </label>
          {!ttsSettings.cloud.apiKey && (
            <p className="provider-warning">⚠ {t("tts.noKey")}</p>
          )}
          {!ttsSettings.cloud.voiceId && ttsSettings.cloud.provider === "minimax" && (
            <p className="provider-warning">⚠ {t("tts.noVoiceId")}</p>
          )}
        </>
      )}

      {ttsSettings.source === "local" && (
        <>
      <label>
        {t("tts.piperPath")}
        <div className="input-with-button">
          <input
            type="text"
            value={settings.binaryPath}
            onChange={(e) => setSettings({ ...settings, binaryPath: e.target.value })}
            placeholder={t("tts.piperMissing")}
          />
          <button type="button" onClick={() => void pickBinary()}>
            {t("common.browse")}
          </button>
        </div>
      </label>
      {!settings.binaryPath && (
        <p className="provider-warning">
          ⚠ {t("tts.noPiper")}
        </p>
      )}

      <label>
        {t("tts.voicesDir")}
        <input
          type="text"
          value={settings.voicesDir}
          onChange={(e) => setSettings({ ...settings, voicesDir: e.target.value })}
        />
      </label>

      <div className="whisper-models">
        <p className="muted">
          {t("tts.voiceHelp")}
        </p>
        {voices.map((v) => {
          const isDownloaded = downloaded.has(v.id);
          const progress = downloadProgress[v.id];
          const error = downloadErrors[v.id];
          return (
            <div key={v.id}>
              <div className={`whisper-model-row ${settings.voice === v.id ? "active" : ""}`}>
                <label className="whisper-model-radio">
                  <input
                    type="radio"
                    name="piper-voice"
                    checked={settings.voice === v.id}
                    disabled={!isDownloaded}
                    onChange={() => setSettings({ ...settings, voice: v.id })}
                  />
                  {v.label}
                </label>
                {progress !== undefined ? (
                  <span className="muted">{t("common.downloading", { percent: Math.round(progress * 100) })}</span>
                ) : isDownloaded ? (
                  <button type="button" onClick={() => void remove(v.id)}>
                    {t("common.delete")}
                  </button>
                ) : (
                  <button type="button" onClick={() => void download(v.id)}>
                    {t("common.download")}
                  </button>
                )}
              </div>
              {error && <p className="error">⚠ {error}</p>}
            </div>
          );
        })}
      </div>
        </>
      )}
    </section>
  );
}
