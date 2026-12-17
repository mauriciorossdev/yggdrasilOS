import "./setup.css";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useGateway } from "@yggdrasil/client-web";
import { LANGUAGES } from "@yggdrasil/ui-kit";
import { createAsciiTree, type AsciiTree } from "@yggdrasil/ui-kit/ascii-tree";
import { applyLanguage, t, useI18n, type Key } from "../i18n/index.js";
import { useSpeechModel } from "../mic/useSpeechModel.js";
import { applyAgent } from "../settings/applyAgent.js";
import { AgentSection, CLAUDE_AGENT_ID, OWN_AGENT_ID } from "../settings/sections/AgentSection.js";
import { ApprovalSelect, LEVELS } from "../settings/sections/ApprovalSelect.js";
import { NameSuggestions } from "../settings/sections/NameSuggestions.js";
import { ProvidersSection } from "../settings/sections/ProvidersSection.js";
import { WakeTraining } from "../settings/sections/WakeTraining.js";
import type { ConfigGetResult, ConfigShape, ProviderInfo, VoiceSettings } from "../types.js";
import { MicCheck } from "./MicCheck.js";
import { setSetupOpen } from "./store.js";

const STEPS = ["language", "provider", "name", "email", "mic", "assistant", "approvals", "summary"] as const;
type Step = (typeof STEPS)[number];
type Draft = { voice: VoiceSettings; config: ConfigShape; apiKeyEdits: Record<string, string> };

/** What skipping a step leaves as it was. */
function restore(step: Step, draft: Draft, initial: Draft): Draft {
  const voice = (...keys: Array<keyof VoiceSettings>) => ({
    ...draft,
    voice: { ...draft.voice, ...Object.fromEntries(keys.map((key) => [key, initial.voice[key]])) },
  });
  switch (step) {
    case "language":
      return voice("language");
    case "provider":
      return { ...draft, config: initial.config, apiKeyEdits: {} };
    case "name":
      return voice("userName");
    case "email":
      return voice("userEmail");
    case "mic":
      return voice("micId");
    case "assistant":
      return voice("wakePhrase", "wakeVariants");
    case "approvals":
      return voice("approvalLevel");
    default:
      return draft;
  }
}

/** The first-run setup, with the desktop wizard's tree growing behind it. */
export function SetupWizard() {
  useI18n();
  const { call } = useGateway();
  const [step, setStep] = useState(0);
  const [initial, setInitial] = useState<Draft | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [firstRun, setFirstRun] = useState(false);
  const [listen, setListen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const model = useSpeechModel();
  const canvas = useRef<HTMLCanvasElement>(null);
  const tree = useRef<AsciiTree | null>(null);
  const id = STEPS[step];

  useEffect(() => {
    void (async () => {
      try {
        const [cfg, list, saved, setup] = await Promise.all([
          call<ConfigGetResult>("config.get"),
          call<{ providers: ProviderInfo[] }>("providers.list"),
          window.yggdrasil.voice.getSettings(),
          window.yggdrasil.setup.getState(),
        ]);
        // A new install starts from what the desktop already knows.
        const voice = setup.needed
          ? { ...saved, language: saved.language || setup.desktop.language, userName: saved.userName || setup.desktop.userName }
          : saved;
        applyLanguage(voice.language);
        const start = { voice, config: cfg.config, apiKeyEdits: {} };
        setFirstRun(setup.needed);
        setListen(setup.needed || voice.handsFree);
        setProviders(list.providers ?? []);
        setInitial({ ...start, voice: saved });
        setDraft(start);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    })();
  }, [call]);

  useEffect(() => {
    if (!canvas.current) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const grown = createAsciiTree(canvas.current, { realms: STEPS.length, reducedMotion });
    tree.current = grown;
    grown.restart();
    return () => {
      grown.dispose();
      tree.current = null;
    };
  }, []);
  useEffect(() => tree.current?.setLit(step), [step]);

  // The model is large: fetch it while the other questions are answered.
  const { ready, download } = model;
  useEffect(() => {
    if (step > 0 && ready === false) void download();
  }, [step > 0, ready, download]);

  const close = async () => {
    if (initial) applyLanguage(initial.voice.language);
    if (firstRun) await window.yggdrasil.setup.complete();
    setSetupOpen(false);
  };

  const finish = async () => {
    if (!draft) return;
    setBusy(true);
    setError(null);
    try {
      const voice = { ...draft.voice, handsFree: listen && ready === true };
      await applyAgent(call, voice, draft.config, draft.apiKeyEdits);
      await window.yggdrasil.setup.complete();
      setSetupOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  const next = (event: FormEvent) => {
    event.preventDefault();
    if (id === "summary") void finish();
    else setStep(step + 1);
  };
  const skip = () => {
    if (!draft || !initial) return;
    if (id === "language") applyLanguage(initial.voice.language);
    setDraft(restore(id, draft, initial));
    setStep(step + 1);
  };

  const setVoice = (voice: VoiceSettings) => setDraft((d) => d && { ...d, voice });
  const setConfig = (config: ConfigShape) => setDraft((d) => d && { ...d, config });

  const body = () => {
    if (!draft) return <p className="muted">{t("common.loading")}</p>;
    const { voice, config } = draft;
    const claude = config.defaultAgent === CLAUDE_AGENT_ID;
    const own = config.agents?.find((a) => a.id === OWN_AGENT_ID);
    switch (id) {
      case "language":
        return (
          <label>
            {t("common.language")}
            <select
              autoFocus
              value={voice.language}
              onChange={(e) => {
                const language = e.target.value as VoiceSettings["language"];
                applyLanguage(language);
                setVoice({ ...voice, language });
              }}
            >
              <option value="">{t("general.system")}</option>
              {LANGUAGES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
        );
      case "provider":
        return (
          <>
            <AgentSection config={config} setConfig={setConfig} providers={providers} settings={voice} setSettings={setVoice} basic />
            {!claude && own?.provider && (
              <ProvidersSection
                config={config}
                setConfig={setConfig}
                providers={providers.filter((p) => p.id === own.provider)}
                apiKeyEdits={draft.apiKeyEdits}
                setApiKeyEdits={(apiKeyEdits) => setDraft({ ...draft, apiKeyEdits })}
                basic
              />
            )}
          </>
        );
      case "name":
        return (
          <label>
            {t("profile.name")}
            <input autoFocus value={voice.userName} maxLength={40} onChange={(e) => setVoice({ ...voice, userName: e.target.value })} />
          </label>
        );
      case "email":
        return (
          <label>
            {t("profile.email")}
            <input autoFocus type="email" value={voice.userEmail} onChange={(e) => setVoice({ ...voice, userEmail: e.target.value })} />
          </label>
        );
      case "mic":
        return <MicCheck micId={voice.micId} onChange={(micId) => setVoice({ ...voice, micId })} />;
      case "assistant":
        return (
          <>
            <label>
              {t("setup.assistantName")}
              <input
                autoFocus
                value={voice.wakePhrase}
                onChange={(e) => setVoice({ ...voice, wakePhrase: e.target.value, wakeVariants: [] })}
              />
            </label>
            <NameSuggestions settings={voice} setSettings={setVoice} />
            {model.progress !== null && <p className="muted">{t("common.downloading", { percent: Math.round(model.progress * 100) })}</p>}
            {ready === false && model.progress === null && (
              <button type="button" onClick={() => void download()}>
                {t("handsfree.download")}
              </button>
            )}
            {!ready && <p className="muted">{t("setup.trainLater")}</p>}
            {model.error && <p className="error">⚠ {model.error}</p>}
            <WakeTraining settings={voice} setSettings={setVoice} modelReady={ready === true} hideMic />
          </>
        );
      case "approvals":
        return <ApprovalSelect value={voice.approvalLevel} onChange={(approvalLevel) => setVoice({ ...voice, approvalLevel })} />;
      case "summary": {
        const agent = config.agents?.find((a) => a.id === (claude ? CLAUDE_AGENT_ID : OWN_AGENT_ID));
        const level = LEVELS.find((l) => l.id === voice.approvalLevel);
        const rows: Array<[Key, string]> = [
          ["common.language", LANGUAGES.find((l) => l.id === voice.language)?.label ?? t("general.system")],
          ["agent.engine", [claude ? "Claude Code" : agent?.provider, agent?.model].filter(Boolean).join(" · ")],
          ["profile.name", voice.userName],
          ["profile.email", voice.userEmail],
          ["setup.assistantName", voice.wakePhrase],
          ["handsfree.approvals", level ? t(level.label) : voice.approvalLevel],
        ];
        return (
          <>
            <dl className="setup-summary">
              {rows.map(([key, value]) => (
                <div key={key}>
                  <dt>{t(key)}</dt>
                  <dd>{value || "—"}</dd>
                </div>
              ))}
            </dl>
            <label className="setup-check">
              <input type="checkbox" checked={listen && ready === true} disabled={ready !== true} onChange={(e) => setListen(e.target.checked)} />
              {t("setup.listen")}
            </label>
            {ready !== true && <p className="muted">{t("setup.listenLater")}</p>}
          </>
        );
      }
    }
  };

  return (
    <div className="setup">
      <canvas ref={canvas} className="setup-tree" aria-hidden />
      <form className="setup-panel form-controls" onSubmit={next}>
        <div className="setup-top">
          <span>{t("setup.progress", { step: step + 1, total: STEPS.length })}</span>
          <button type="button" onClick={() => void close()}>
            {firstRun ? t("setup.skipAll") : t("common.close")}
          </button>
        </div>
        <div className="setup-step">
          <h2>{t(`setup.${id}.title`)}</h2>
          <p className="muted">{t(`setup.${id}.hint`)}</p>
          {body()}
          {error && <p className="error">⚠ {error}</p>}
        </div>
        <div className="setup-foot">
          {step > 0 && (
            <button type="button" onClick={() => setStep(step - 1)}>
              {t("setup.back")}
            </button>
          )}
          <span className="setup-space" />
          {id !== "summary" && (
            <button type="button" disabled={!draft} onClick={skip}>
              {t("setup.skip")}
            </button>
          )}
          <button type="submit" className="setup-primary" disabled={!draft || busy}>
            {id === "summary" ? t("setup.finish") : t("setup.next")}
          </button>
        </div>
      </form>
    </div>
  );
}
