import { useCallback, useEffect, useRef, useState } from "react";
import { useGateway } from "@yggdrasil/client-web";
import { useI18n } from "../../i18n/index.js";
import { Button, Input } from "../../ui/index.js";
import { SettingRow, SettingsGroup, Switch } from "../layout.js";
import type { HubTestResult, HubUrlCheck, PhoneLinkInfo } from "../../types.js";
import { EMPTY_WIZARD_DRAFT, LinkServerWizard, type WizardDraft } from "./LinkServerWizard.js";
import { hubTestMessage } from "./phoneLinkMessages.js";

type TrustedDevice = { deviceId: string; trustedAt: string };

function ago(t: ReturnType<typeof useI18n>["t"], ms?: number): string {
  if (!ms) return t("set.phone.agoNever");
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return t("set.phone.agoSec", { s });
  return t("set.phone.agoMin", { m: Math.round(s / 60) });
}

/**
 * Settings → Teléfono: publish this desktop to the link server so the phone
 * finds it on its own (notes/asistente-personal/enlace-escritorio.md), and
 * show the one-time QR the phone scans to learn the server's URL + key.
 */
export function PhoneLinkSection() {
  const { t } = useI18n();
  const { call } = useGateway();
  const [info, setInfo] = useState<PhoneLinkInfo | null>(null);
  const [hubUrl, setHubUrl] = useState("");
  const [hubKey, setHubKey] = useState("");
  // A just-generated key has to be readable: the user copies it to the server.
  const [keyGenerated, setKeyGenerated] = useState(false);
  const [copied, setCopied] = useState(false);
  const [urlCheck, setUrlCheck] = useState<HubUrlCheck>("empty");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<HubTestResult | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardDraft, setWizardDraft] = useState<WizardDraft>(EMPTY_WIZARD_DRAFT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [localQr, setLocalQr] = useState<string | null>(null);
  const [trustedDevices, setTrustedDevices] = useState<TrustedDevice[]>([]);

  // Per-project, not per-desktop (unlike the publish settings above) — this
  // reads whichever project's gateway the Settings view is currently open
  // against, same as DocumentsView/WorkflowsView's own useGateway() calls.
  const loadTrustedDevices = useCallback(() => {
    void call<{ devices: TrustedDevice[] }>("devices.trust.list", {})
      .then((res) => setTrustedDevices(res.devices))
      .catch(() => {});
  }, [call]);

  useEffect(() => loadTrustedDevices(), [loadTrustedDevices]);

  const revokeTrust = (deviceId: string) => {
    void call("devices.trust.set", { deviceId, trusted: false }).then(loadTrustedDevices);
  };

  // Phones with their own key (this desktop's, not per project).
  const [devices, setDevices] = useState<Array<{ id: string; name: string; createdAt: string; revokedAt?: string }>>([]);
  useEffect(() => {
    const load = () => void window.yggdrasil.phoneLink.devices().then(setDevices).catch(() => {});
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, []);
  const activeDevices = devices.filter((d) => !d.revokedAt);
  const deviceName = (trustId: string) => devices.find((d) => `key:${d.id}` === trustId)?.name ?? trustId;

  // The shared key of the QR: full access, or only good for asking for an own key.
  const [pairOnly, setPairOnly] = useState<boolean | null>(null);
  useEffect(() => void window.yggdrasil.phoneLink.pairOnly().then(setPairOnly).catch(() => {}), []);
  const [oldPhones, setOldPhones] = useState<Array<{ deviceId: string; lastSeen: number }>>([]);
  useEffect(() => {
    const load = () => void window.yggdrasil.phoneLink.sharedKeyPhones().then(setOldPhones).catch(() => {});
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, []);

  // A key for what cannot ask for one itself (web console, TUI). Shown once.
  const [newKeyName, setNewKeyName] = useState("");
  const [newKey, setNewKey] = useState<string | null>(null);
  const createKey = async () => {
    const issued = await window.yggdrasil.phoneLink.issueDevice(newKeyName.trim());
    setNewKey(issued.key);
    setNewKeyName("");
    setDevices(await window.yggdrasil.phoneLink.devices());
  };

  const apply = (next: PhoneLinkInfo) => {
    setInfo(next);
    setHubUrl(next.hubUrl);
  };

  useEffect(() => {
    void window.yggdrasil.phoneLink.get().then(apply).catch((e) => setError(String(e)));
    const timer = setInterval(() => void window.yggdrasil.phoneLink.get().then(setInfo).catch(() => {}), 10_000);
    return () => clearInterval(timer);
  }, []);

  // Asked to main, the one place that decides what a URL may receive.
  useEffect(() => {
    let current = true;
    void window.yggdrasil.phoneLink.checkUrl(hubUrl).then((check) => {
      if (current) setUrlCheck(check);
    });
    return () => {
      current = false;
    };
  }, [hubUrl]);

  // A result only describes the URL and key it was run with.
  const testToken = useRef(0);
  useEffect(() => {
    testToken.current += 1;
    setTesting(false);
    setTestResult(null);
  }, [hubUrl, hubKey]);

  const testConnection = async () => {
    const token = ++testToken.current;
    setTesting(true);
    setTestResult(null);
    try {
      const result = await window.yggdrasil.phoneLink.test({ hubUrl, hubKey });
      if (token === testToken.current) setTestResult(result);
    } catch (e) {
      if (token === testToken.current) setTestResult({ ok: false, code: "unreachable", detail: e instanceof Error ? e.message : String(e) });
    } finally {
      if (token === testToken.current) setTesting(false);
    }
  };

  const generateKey = async () => {
    setError(null);
    setCopied(false);
    setHubKey(await window.yggdrasil.phoneLink.generateKey());
    setKeyGenerated(true);
  };

  const copyKey = async () => {
    await navigator.clipboard.writeText(hubKey);
    setCopied(true);
  };

  const run = async (fn: () => Promise<PhoneLinkInfo>) => {
    setBusy(true);
    setError(null);
    try {
      apply(await fn());
      setHubKey("");
      setKeyGenerated(false);
      setCopied(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const showQr = async () => {
    setError(null);
    try {
      setQr(await window.yggdrasil.phoneLink.qr());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const showLocalQr = async () => {
    setError(null);
    try {
      setLocalQr(await window.yggdrasil.phoneLink.localQr());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  if (!info) return <p className="muted">{t("set.phone.loading")}</p>;
  const st = info.status;
  const urlBlocked = urlCheck === "invalid" || urlCheck === "insecure-public";
  // Same rule as main's savedKeyWouldMove, which is what actually enforces it.
  const keyNeeded = info.hasHubKey && !!hubUrl.trim() && hubUrl.trim() !== info.hubUrl && !hubKey.trim();

  return (
    <>
      <p className="set-group-intro phone-intro">{t("set.phone.intro")}</p>

      {/* Same network, no link server (connection-ux-review-2026-11-25.md §E). */}
      <SettingsGroup title={t("set.phone.local.title")} intro={t("set.phone.local.intro")}>
        {info.hubUrl ? (
          <p className="set-block muted">{t("set.phone.local.hubWins")}</p>
        ) : (
          <>
            <SettingRow label={t("set.phone.local.enable")}>
              {(ids) => (
                <Switch
                  {...ids}
                  checked={info.localLink.enabled}
                  onChange={(localLink) => {
                    if (busy) return;
                    setLocalQr(null);
                    void run(() => window.yggdrasil.phoneLink.save({ localLink }));
                  }}
                />
              )}
            </SettingRow>
            {info.localLink.error && <p className="set-block error">{t("set.phone.local.error", { error: info.localLink.error })}</p>}
            {info.localLink.active && !info.localLink.url && !info.localLink.error && <p className="set-block error">{t("set.phone.local.noAddress")}</p>}
            {info.localLink.active && info.needsReopen.length > 0 && (
              <p className="set-block error">{t("set.phone.needsReopen", { names: info.needsReopen.join(", ") })}</p>
            )}
            {info.localLink.active && info.localLink.url && (
              <div className="set-block set-line">
                <Button onClick={() => (localQr ? setLocalQr(null) : void showLocalQr())}>
                  {localQr ? t("set.phone.hideQr") : t("set.phone.showQr")}
                </Button>
                <span className="muted">{info.localLink.url}</span>
              </div>
            )}
            {localQr && (
              <div className="set-block">
                <img src={localQr} alt={t("set.phone.qrAlt")} width={240} height={240} />
                <p className="set-hint">{t("set.phone.local.qrHint")}</p>
              </div>
            )}
          </>
        )}
      </SettingsGroup>

      <SettingsGroup title={t("set.phone.hub.title")}>
        <div className="set-block set-line">
          <Button variant="primary" onClick={() => setWizardOpen(true)}>
            {t("set.phone.wiz.open")}
          </Button>
          <span className="muted">{t("set.phone.wiz.openHint")}</span>
        </div>
        {wizardOpen && (
          <LinkServerWizard
            info={info}
            draft={wizardDraft}
            onDraft={setWizardDraft}
            onClose={() => setWizardOpen(false)}
            onFinished={(next) => {
              apply(next);
              setWizardDraft(EMPTY_WIZARD_DRAFT);
            }}
          />
        )}
        <SettingRow stacked label={t("set.phone.hubUrl")}>
          {(ids) => <Input {...ids} type="text" value={hubUrl} placeholder={t("set.phone.hubUrlPlaceholder")} onChange={(e) => setHubUrl(e.target.value)} />}
        </SettingRow>
        {urlCheck === "insecure-public" && <p className="set-block error">{t("set.phone.urlInsecurePublic")}</p>}
        {urlCheck === "invalid" && <p className="set-block error">{t("set.phone.urlInvalid")}</p>}
        {urlCheck === "insecure-local" && <p className="set-block muted">{t("set.phone.urlInsecureLocal")}</p>}
        <SettingRow stacked label={t("set.phone.hubKey")}>
          {(ids) => (
            <div className="set-path">
              <Input
                {...ids}
                type={keyGenerated ? "text" : "password"}
                value={hubKey}
                placeholder={info.hasHubKey ? t("set.phone.keySaved") : t("set.phone.keyPaste")}
                onChange={(e) => setHubKey(e.target.value)}
              />
              <Button disabled={busy} onClick={() => void generateKey()}>
                {t("set.phone.generateKey")}
              </Button>
              {keyGenerated && <Button onClick={() => void copyKey()}>{copied ? t("set.phone.copied") : t("set.phone.copyKey")}</Button>}
            </div>
          )}
        </SettingRow>
        {keyGenerated && <p className="set-block muted">{t("set.phone.generatedHint")}</p>}
        {keyNeeded && !urlBlocked && <p className="set-block muted">{t("set.phone.keyNeededForUrl")}</p>}
        <div className="set-block set-line">
          <Button disabled={busy || urlBlocked || keyNeeded} onClick={() => void run(() => window.yggdrasil.phoneLink.save({ hubUrl, hubKey }))}>
            {t("set.phone.save")}
          </Button>
          <Button disabled={testing || urlBlocked || urlCheck === "empty"} onClick={() => void testConnection()}>
            {testing ? t("set.phone.testing") : t("set.phone.test")}
          </Button>
          {testResult && (
            <span className={testResult.ok ? "muted" : "error"} role="status">
              {hubTestMessage(t, testResult)}
            </span>
          )}
        </div>
        <SettingRow label={t("set.phone.publish")}>
          {(ids) => (
            <Switch
              {...ids}
              checked={info.publish}
              onChange={(publish) => {
                if (busy || urlBlocked || keyNeeded) return;
                void run(() => window.yggdrasil.phoneLink.save({ hubUrl, hubKey, publish }));
              }}
            />
          )}
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup title={t("set.phone.statusTitle")}>
        <div className="set-block">
          <p className="set-hint">
            {t("set.phone.machine")} <strong>{info.desktopName}</strong> · {t("set.phone.lan")} {info.addresses.lan ?? "—"} · Tailscale:{" "}
            {info.addresses.tailscale ?? t("set.phone.notDetected")}
          </p>
          <p className={st.state === "error" ? "set-hint error" : "set-hint"}>
            {st.state === "disabled" && t("set.phone.stDisabled")}
            {st.state === "idle" && t("set.phone.stIdle")}
            {st.state === "ok" && t("set.phone.stOk", { ago: ago(t, st.lastOkAt) })}
            {st.state === "error" && t("set.phone.stError", { error: st.lastError ?? "", ago: ago(t, st.lastOkAt) })}
          </p>
          <p className={info.tunnel.state === "error" ? "set-hint error" : "set-hint"}>
            {t("set.phone.tunnel")}{" "}
            {info.tunnel.state === "disabled" && t("set.phone.tunOff")}
            {info.tunnel.state === "connecting" && t("set.phone.tunConnecting")}
            {info.tunnel.state === "connected" && t("set.phone.tunConnected")}
            {info.tunnel.state === "error" && t("set.phone.tunError", { detail: info.tunnel.lastError ? ` (${info.tunnel.lastError})` : "" })}
          </p>
          {info.needsReopen.length > 0 && <p className="set-hint error">{t("set.phone.needsReopen", { names: info.needsReopen.join(", ") })}</p>}
          <div className="set-line">
            <Button disabled={busy || !info.publish} onClick={() => void run(() => window.yggdrasil.phoneLink.publishNow())}>
              {t("set.phone.publishNow")}
            </Button>
            <Button disabled={!info.hasHubKey || !info.hubUrl || info.hubUrlCheck === "insecure-public"} onClick={() => (qr ? setQr(null) : void showQr())}>
              {qr ? t("set.phone.hideQr") : t("set.phone.showQr")}
            </Button>
          </div>
          {qr && (
            <>
              <img src={qr} alt={t("set.phone.qrAlt")} width={240} height={240} />
              <p className="set-hint">{t("set.phone.qrHint")}</p>
            </>
          )}
          {error && <p className="error">{error}</p>}
        </div>
      </SettingsGroup>

      <SettingsGroup title={t("set.pair.listTitle")} intro={t("set.pair.listIntro")}>
        {pairOnly !== null && (
          <SettingRow label={t("set.pair.oldAccess")}>
            {(ids) => (
              <Switch
                {...ids}
                checked={!pairOnly}
                onChange={(allowed) => void window.yggdrasil.phoneLink.setPairOnly(!allowed).then(setPairOnly)}
              />
            )}
          </SettingRow>
        )}
        {pairOnly !== null && <p className="set-block muted">{t("set.pair.oldAccessHint")}</p>}
        {pairOnly === false && (
          <div className="set-block">
            <p className="set-hint">{t("set.pair.revokeCaveat")}</p>
            <p className="set-hint">{t(oldPhones.length ? "set.pair.missing" : "set.pair.missingNone")}</p>
            {oldPhones.map((p) => (
              <p key={p.deviceId} className="set-hint">
                <code>{p.deviceId}</code> · {ago(t, p.lastSeen)}
              </p>
            ))}
          </div>
        )}
        {activeDevices.length === 0 ? (
          <p className="set-block muted">{t("set.pair.listNone")}</p>
        ) : (
          activeDevices.map((d) => (
            <div key={d.id} className="set-row">
              <div className="set-row-text">
                <span className="set-label">{d.name}</span>
                <p className="set-hint">{new Date(d.createdAt).toLocaleDateString()}</p>
              </div>
              <Button size="sm" onClick={() => void window.yggdrasil.phoneLink.revokeDevice(d.id).then(setDevices)}>
                {t("set.pair.revoke")}
              </Button>
            </div>
          ))
        )}
        <div className="set-block">
          <p className="set-hint">{t("set.pair.createHint")}</p>
          <div className="set-line">
            <Input value={newKeyName} placeholder={t("set.pair.createName")} onChange={(e) => setNewKeyName(e.target.value)} />
            <Button size="sm" disabled={!newKeyName.trim()} onClick={() => void createKey()}>
              {t("set.pair.create")}
            </Button>
          </div>
          {newKey && (
            <>
              <p className="set-hint">{t("set.pair.createdHint")}</p>
              <div className="set-line">
                <code>{newKey}</code>
                <Button size="sm" onClick={() => void navigator.clipboard.writeText(newKey)}>
                  {t("set.pair.copy")}
                </Button>
                <Button size="sm" onClick={() => setNewKey(null)}>
                  {t("set.pair.hide")}
                </Button>
              </div>
            </>
          )}
        </div>
      </SettingsGroup>

      <SettingsGroup title={t("set.phone.trustedTitle")} intro={t("set.phone.trustedIntro")}>
        {trustedDevices.length === 0 ? (
          <p className="set-block muted">{t("set.phone.trustedNone")}</p>
        ) : (
          trustedDevices.map((d) => (
            <div key={d.deviceId} className="set-row">
              <div className="set-row-text">
                <span className="set-label trusted-device-id">{deviceName(d.deviceId)}</span>
                <p className="set-hint">{t("set.phone.trustedAgo", { ago: ago(t, new Date(d.trustedAt).getTime()) })}</p>
              </div>
              <Button size="sm" onClick={() => revokeTrust(d.deviceId)}>
                {t("set.phone.untrust")}
              </Button>
            </div>
          ))
        )}
      </SettingsGroup>
    </>
  );
}
