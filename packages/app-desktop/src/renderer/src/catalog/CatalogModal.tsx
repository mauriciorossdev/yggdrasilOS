import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n, type MessageKey } from "../i18n/index.js";
import type { CatalogEntry, CatalogInstalled, CatalogPreview, CatalogType } from "../types.js";
import { CatalogVariables } from "./CatalogVariables.js";
import { ROLES_CHANGED } from "./rolesChanged.js";
import { filterCatalog, readableDescription } from "./filterCatalog.js";

const TYPES: Array<{ type: CatalogType; label: MessageKey }> = [
  { type: "agent", label: "catalog.agents" },
  { type: "skill", label: "catalog.skills" },
  { type: "mcp", label: "catalog.mcps" },
  { type: "hook", label: "catalog.hooks" },
];
const MAX_ROWS = 100;

/**
 * Search the aitmpl catalogue, read everything a component brings and install it in this project. Nothing is
 * installed without ticking the notice, and the files come from main, which kept the reviewed copy.
 */
export function CatalogModal({ onClose, onChanged }: { onClose: () => void; onChanged?: () => void }) {
  const { t } = useI18n();
  const [type, setType] = useState<CatalogType>("agent");
  const [entries, setEntries] = useState<CatalogEntry[] | null>(null);
  const [installed, setInstalled] = useState<CatalogInstalled[]>([]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [selected, setSelected] = useState<CatalogEntry | null>(null);
  const [preview, setPreview] = useState<CatalogPreview | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const reloadInstalled = useCallback(async () => {
    const res = await window.yggdrasil.catalog.installed();
    if (res.ok) setInstalled(res.value);
  }, []);

  const clear = () => {
    setPreview(null);
    setAccepted(false);
    setReplace(false);
    setError(null);
    setMessage(null);
  };

  useEffect(() => {
    let stale = false;
    setEntries(null);
    setSelected(null);
    setCategory("");
    clear();
    void window.yggdrasil.catalog.list(type).then((res) => {
      if (stale) return;
      if (res.ok) setEntries(res.value);
      else {
        setEntries([]);
        setError(res.error);
      }
    });
    void reloadInstalled();
    return () => {
      stale = true;
    };
  }, [type, reloadInstalled]);

  const categories = useMemo(() => [...new Set((entries ?? []).map((e) => e.category))].sort(), [entries]);
  const matches = useMemo(() => filterCatalog(entries ?? [], query, category), [entries, query, category]);
  const isInstalled = (id: string) => installed.some((i) => i.type === type && i.id === id);

  const review = async () => {
    if (!selected) return;
    clear();
    setBusy(true);
    const res = await window.yggdrasil.catalog.preview(selected.type, selected.id);
    setBusy(false);
    if (res.ok) setPreview(res.value);
    else setError(res.error);
  };

  const install = async () => {
    if (!preview) return;
    setBusy(true);
    const res = await window.yggdrasil.catalog.install(preview.planId, accepted, replace);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    clear();
    setMessage(t(preview.type === "mcp" ? "catalog.doneMcp" : "catalog.done"));
    await reloadInstalled();
    onChanged?.();
  };

  const saveRole = async () => {
    if (!preview) return;
    setBusy(true);
    const res = await window.yggdrasil.catalog.saveRole(preview.planId, accepted);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setMessage(t("catalog.roleSaved"));
    window.dispatchEvent(new Event(ROLES_CHANGED));
  };

  const remove = async () => {
    if (!selected || !window.confirm(t("catalog.removeConfirm", { name: selected.name }))) return;
    clear();
    setBusy(true);
    const res = await window.yggdrasil.catalog.remove(selected.type, selected.id);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setMessage(res.value.kept.length ? t("catalog.removedKept", { list: res.value.kept.join(", ") }) : t("catalog.removed"));
    await reloadInstalled();
    onChanged?.();
  };

  const scripts = preview?.files.filter((f) => f.script).map((f) => f.path) ?? [];

  return createPortal(
    <div className="modal-overlay catalog-overlay" onClick={onClose}>
      <div className="modal catalog-modal" role="dialog" aria-label={t("catalog.title")} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{t("catalog.title")}</h2>
          <button type="button" className="icon-btn" aria-label={t("catalog.close")} onClick={onClose}>
            ✕
          </button>
        </div>
        <p className="muted">{t("catalog.intro")}</p>
        <div className="catalog-filters">
          {TYPES.map((x) => (
            <button key={x.type} type="button" aria-pressed={type === x.type} onClick={() => setType(x.type)}>
              {t(x.label)}
            </button>
          ))}
          <input type="text" autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("catalog.search")} />
          <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label={t("catalog.category")}>
            <option value="">{t("catalog.allCategories")}</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div className="catalog-body">
          <ul className="catalog-list">
            {entries === null && <li className="muted">{t("catalog.loading")}</li>}
            {entries !== null && matches.length === 0 && <li className="muted">{t("catalog.none")}</li>}
            {matches.slice(0, MAX_ROWS).map((e) => (
              <li key={e.id}>
                <button
                  type="button"
                  aria-current={selected?.id === e.id}
                  onClick={() => {
                    setSelected(e);
                    clear();
                  }}
                >
                  <strong>{e.name}</strong>
                  <span className="muted">
                    {e.category}
                    {isInstalled(e.id) ? ` · ${t("catalog.installed")}` : ""}
                  </span>
                </button>
              </li>
            ))}
            {matches.length > MAX_ROWS && <li className="muted">{t("catalog.more", { count: matches.length - MAX_ROWS })}</li>}
          </ul>

          <div className="catalog-detail">
            {type === "mcp" && <CatalogVariables version={installed.length} />}
            {!selected && <p className="muted">{t("catalog.pick")}</p>}
            {selected && (
              <>
                <h3>{selected.name}</h3>
                <p className="catalog-description">{readableDescription(selected.description)}</p>
                <div className="agent-form-actions">
                  <button type="button" onClick={() => void review()} disabled={busy}>
                    {busy ? t("catalog.working") : t("catalog.review")}
                  </button>
                  {isInstalled(selected.id) && (
                    <button type="button" onClick={() => void remove()} disabled={busy}>
                      {t("catalog.remove")}
                    </button>
                  )}
                </div>
              </>
            )}
            {error && <p className="error">{error}</p>}
            {message && <p role="status">{message}</p>}

            {preview && (
              <div className="catalog-review">
                <p className="muted">
                  {t("catalog.from", { repo: preview.repo, commit: preview.commit.slice(0, 7) })}{" "}
                  <a href={preview.sourceUrl} target="_blank" rel="noreferrer">
                    {t("catalog.source")}
                  </a>
                </p>
                {scripts.length > 0 && <p className="catalog-warning">{t("catalog.scripts", { list: scripts.join(", ") })}</p>}
                {preview.commands.length > 0 && <p className="catalog-warning">{t("catalog.commands", { list: preview.commands.join(" · ") })}</p>}
                {preview.envVars.length > 0 && <p className="catalog-warning">{t("catalog.envVars", { list: preview.envVars.join(", ") })}</p>}
                {preview.type === "hook" && <p className="muted">{t("catalog.hookScope")}</p>}
                {preview.replacesEarlierHooks && <p>{t("catalog.hookReplaced")}</p>}
                {preview.toEdit.length > 0 && <p>{t("catalog.toEdit", { list: preview.toEdit.join(", ") })}</p>}
                {preview.ownedBy && <p className="catalog-warning">{t("catalog.ownedBy", { id: preview.ownedBy })}</p>}
                <p className="muted">{t("catalog.worktrees")}</p>

                <h4>{t("catalog.files", { count: preview.files.length })}</h4>
                {preview.files.map((f, i) => (
                  <details key={f.path} open={i === 0}>
                    <summary>
                      <code>{f.path}</code>{" "}
                      <span className="muted">
                        {f.merge
                          ? t("catalog.fileMerge")
                          : preview.conflicts.includes(f.path)
                          ? t("catalog.fileReplaces")
                          : f.isNew
                            ? t("catalog.fileNew")
                            : t("catalog.fileSame")}
                      </span>
                    </summary>
                    {f.text === null ? <p className="muted">{t("catalog.binary", { size: f.size })}</p> : <pre>{f.text}</pre>}
                    {f.previousText !== null && (
                      <>
                        <p className="muted">{t("catalog.current")}</p>
                        <pre>{f.previousText}</pre>
                      </>
                    )}
                  </details>
                ))}

                {preview.conflicts.length > 0 && (
                  <label className="catalog-check">
                    <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
                    <span>{t("catalog.replace", { list: preview.conflicts.join(", ") })}</span>
                  </label>
                )}
                <label className="catalog-check">
                  <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
                  <span>{t("catalog.notice")}</span>
                </label>
                <button type="button" onClick={() => void install()} disabled={busy || !accepted || !!preview.ownedBy || (preview.conflicts.length > 0 && !replace)}>
                  {t("catalog.install")}
                </button>
                {preview.type === "agent" && (
                  <button type="button" className="catalog-role" onClick={() => void saveRole()} disabled={busy || !accepted}>
                    {t("catalog.saveRole")}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
