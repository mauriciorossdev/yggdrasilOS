import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/index.js";
import { Button, Input } from "../ui/index.js";
import { errorText } from "./errorText.js";
import type { CatalogVariables as Variables } from "../types.js";

/**
 * The keys this project's MCP servers ask for. Saving one here stores it encrypted outside the project; leaving it
 * empty means the pane uses whatever the user defined themselves. Saved values are never shown again.
 */
export function CatalogVariables({ version }: { version: number }) {
  const { t } = useI18n();
  const tr = useRef(t);
  tr.current = t;
  const [data, setData] = useState<Variables | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const res = await window.yggdrasil.catalog.variables();
    if (res.ok) setData(res.value);
    else setError(errorText(res, tr.current));
  }, []);
  useEffect(() => {
    void reload();
  }, [reload, version]);

  const save = async (name: string, value: string) => {
    const res = await window.yggdrasil.catalog.setVariable(name, value);
    setError(res.ok ? null : errorText(res, tr.current));
    setDrafts((d) => ({ ...d, [name]: "" }));
    await reload();
  };

  if (!data || data.variables.length === 0) return error ? <p className="error">{error}</p> : null;
  return (
    <details className="catalog-variables" open>
      <summary>{t("catalog.vars.title", { count: data.variables.length })}</summary>
      <p className="muted">{t(data.canStore ? "catalog.vars.intro" : "catalog.vars.noKeychain")}</p>
      {data.variables.map((v) => (
        <div key={v.name} className="catalog-variable">
          <code>{v.name}</code>
          <span className="muted">
            {v.saved ? t("catalog.vars.saved") : v.inEnvironment ? t("catalog.vars.yours") : t("catalog.vars.missing")}
            {v.used ? "" : ` · ${t("catalog.vars.unused")}`}
          </span>
          {data.canStore && v.storable && (
            <>
              <Input
                type="password"
                autoComplete="off"
                aria-label={v.name}
                value={drafts[v.name] ?? ""}
                onChange={(e) => setDrafts((d) => ({ ...d, [v.name]: e.target.value }))}
                placeholder={t("catalog.vars.placeholder")}
              />
              <Button size="sm" disabled={!drafts[v.name]} onClick={() => void save(v.name, drafts[v.name]!)}>
                {t("catalog.vars.save")}
              </Button>
            </>
          )}
          {!v.storable && <span className="muted">{t("catalog.vars.ownOnly")}</span>}
          {v.saved && (
            <Button size="sm" variant="danger" onClick={() => void save(v.name, "")}>
              {t("catalog.vars.delete")}
            </Button>
          )}
        </div>
      ))}
      {error && <p className="error">{error}</p>}
    </details>
  );
}
