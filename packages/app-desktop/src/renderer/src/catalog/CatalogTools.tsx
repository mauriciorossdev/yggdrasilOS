import { useState } from "react";
import { useI18n } from "../i18n/index.js";
import { Button } from "../ui/index.js";
import type { CatalogPreview, CatalogProbeResult } from "../types.js";
import { errorText } from "./errorText.js";

/**
 * What an MCP server says it offers, asked only when the user presses the button: a remote one over the network, a
 * local one inside Docker. Everything it answers is third-party text, shown as plain text.
 */
export function CatalogTools({ planId, probe, sandbox }: { planId: string; probe: CatalogPreview["probe"]; sandbox: CatalogPreview["sandbox"] }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CatalogProbeResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (probe === "needsSetup") return <p className="catalog-note">{t("catalog.toolsNeedsSetup")}</p>;
  if (sandbox === "needsSetup") return <p className="catalog-note">{t("catalog.sandboxNeedsSetup")}</p>;
  const remote = probe;
  if (!remote && !sandbox) return null;

  const ask = async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    const res = await window.yggdrasil.catalog.probe(planId);
    setBusy(false);
    if (res.ok) setResult(res.value);
    else setError(errorText(res, t));
  };

  const failure = (): string => {
    if (result?.status !== "failed") return "";
    if (!remote) return t(`catalog.sandboxReason.${result.reason as SandboxReason}`);
    return t("catalog.toolsFailed", { reason: t(`catalog.toolsReason.${result.reason as RemoteReason}`) });
  };

  return (
    <div className="catalog-tools">
      <div className="catalog-actions">
        <Button onClick={() => void ask()} disabled={busy}>
          {remote ? t(busy ? "catalog.toolsAsking" : "catalog.tools") : t(busy ? "catalog.sandboxRunning" : "catalog.sandbox")}
        </Button>
      </div>
      <p className="catalog-note">
        {remote ? t("catalog.toolsNotice", { host: remote.host }) : sandbox && t("catalog.sandboxNotice", { package: sandbox.package, registry: sandbox.registry })}
      </p>
      {!remote && sandbox && sandbox.declaresEnv && <p className="catalog-note">{t("catalog.sandboxEnv")}</p>}
      <div role="status">
        {error && <p className="error">{error}</p>}
        {result?.status === "account" && <p className="catalog-note">{t("catalog.toolsAccount")}</p>}
        {result?.status === "failed" && <p className="catalog-note">{failure()}</p>}
        {result?.status === "ok" && result.tools.length === 0 && <p className="catalog-note">{t(remote ? "catalog.toolsNone" : "catalog.sandboxNone")}</p>}
        {result?.status === "ok" && result.tools.length > 0 && (
          <>
            <h4>{t(remote ? "catalog.toolsTitle" : "catalog.sandboxTitle", { count: result.tools.length })}</h4>
            <p className="catalog-note">{t(remote ? "catalog.toolsDiffer" : "catalog.sandboxDiffer")}</p>
            <ul className="catalog-tool-list">
              {result.tools.map((tool, i) => (
                <li key={i}>
                  <code>{tool.name}</code>
                  {(tool.readOnly || tool.destructive) && <em>{t(tool.destructive ? "catalog.toolsDestructive" : "catalog.toolsReadOnly")}</em>}
                  {tool.description && <span>{tool.description}</span>}
                </li>
              ))}
            </ul>
            {result.more && <p className="catalog-note">{t("catalog.toolsMore", { count: result.tools.length })}</p>}
          </>
        )}
      </div>
    </div>
  );
}

type Reason = Extract<CatalogProbeResult, { status: "failed" }>["reason"];
type RemoteReason = Extract<Reason, "timeout" | "redirect" | "tooBig" | "blocked" | "answer">;
type SandboxReason = Exclude<Reason, "timeout" | "redirect" | "blocked" | "answer">;
