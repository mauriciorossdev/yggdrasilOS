import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n, type MessageKey } from "../i18n/index.js";
import { Button, Chip, Input, Modal, Select, Tabs } from "../ui/index.js";
import type { CatalogLink, CatalogEntry, CatalogInstalled, CatalogPreview, CatalogType } from "../types.js";
import { CatalogTools } from "./CatalogTools.js";
import { CatalogVariables } from "./CatalogVariables.js";
import { CommunityCatalog } from "./CommunityCatalog.js";
import { CommunityThemes } from "./CommunityThemes.js";
import { errorText } from "./errorText.js";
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
export function CatalogModal({ onClose, onChanged, initialSource = "aitmpl", focus }: { onClose: () => void; onChanged?: () => void; initialSource?: "aitmpl" | "yggdrasil"; focus?: CatalogLink | null }) {
  const { t } = useI18n();
  const [source, setSource] = useState<"aitmpl" | "yggdrasil">(initialSource);
  const tr = useRef(t);
  tr.current = t;
  const [shared, setShared] = useState<"complementos" | "themes">(focus?.kind === "theme" ? "themes" : "complementos");
  // A link can arrive with the window already open, on another tab.
  useEffect(() => {
    if (!focus) return;
    setSource("yggdrasil");
    setShared(focus.kind === "theme" ? "themes" : "complementos");
  }, [focus]);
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
    if (source !== "aitmpl") return;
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
        setError(errorText(res, tr.current));
      }
    });
    void reloadInstalled();
    return () => {
      stale = true;
    };
  }, [type, reloadInstalled, source]);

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
    else setError(errorText(res, tr.current));
  };

  const install = async () => {
    if (!preview) return;
    setBusy(true);
    const res = await window.yggdrasil.catalog.install(preview.planId, accepted, replace);
    setBusy(false);
    if (!res.ok) {
      setError(errorText(res, tr.current));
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
      setError(errorText(res, tr.current));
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
      setError(errorText(res, tr.current));
      return;
    }
    setMessage(res.value.kept.length ? t("catalog.removedKept", { list: res.value.kept.join(", ") }) : t("catalog.removed"));
    await reloadInstalled();
    onChanged?.();
  };

  const scripts = preview?.files.filter((f) => f.script).map((f) => f.path) ?? [];

  return (
    <Modal title={t("catalog.title")} onClose={onClose} className="catalog-modal">
      <Tabs
        tabs={[
          { id: "aitmpl", label: t("catalog.sourceAitmpl") },
          { id: "yggdrasil", label: t("catalog.sourceYggdrasil") },
        ]}
        active={source}
        onSelect={(id) => setSource(id as "aitmpl" | "yggdrasil")}
      />
      {source === "yggdrasil" ? (
        <>
          <Tabs
            tabs={[
              { id: "complementos", label: t("community.kindComplementos") },
              { id: "themes", label: t("community.kindThemes") },
            ]}
            active={shared}
            onSelect={(id) => setShared(id as "complementos" | "themes")}
          />
          {shared === "themes" ? (
            <CommunityThemes focusId={focus?.kind === "theme" ? focus.id : null} />
          ) : (
            <CommunityCatalog onChanged={onChanged} focusId={focus?.kind === "complemento" ? focus.id : null} />
          )}
        </>
      ) : (
        <>
      <p className="catalog-intro">{t("catalog.intro")}</p>
      <Tabs tabs={TYPES.map((x) => ({ id: x.type, label: t(x.label) }))} active={type} onSelect={(id) => setType(id as CatalogType)} />
      <div className="catalog-filters">
        <Input type="text" autoFocus aria-label={t("catalog.search")} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("catalog.search")} />
        <Select value={category} onChange={(e) => setCategory(e.target.value)} aria-label={t("catalog.category")}>
          <option value="">{t("catalog.allCategories")}</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
      </div>

      <div className="catalog-body">
        <ul className="catalog-list">
          {entries === null && <li className="catalog-note">{t("catalog.loading")}</li>}
          {entries !== null && matches.length === 0 && <li className="catalog-note">{t("catalog.none")}</li>}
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
                <span>
                  {e.category}
                  {isInstalled(e.id) ? ` · ${t("catalog.installed")}` : ""}
                </span>
              </button>
            </li>
          ))}
          {matches.length > MAX_ROWS && <li className="catalog-note">{t("catalog.more", { count: matches.length - MAX_ROWS })}</li>}
        </ul>

        <div className="catalog-detail">
          {type === "mcp" && <CatalogVariables version={installed.length} />}
          {!selected && <p className="catalog-empty">{t("catalog.pick")}</p>}
          {selected && (
            <>
              <div className="catalog-title">
                <h3>{selected.name}</h3>
                <Chip tone="neutral">{selected.category}</Chip>
                {isInstalled(selected.id) && <Chip tone="ready">{t("catalog.installed")}</Chip>}
              </div>
              <p className="catalog-description">{readableDescription(selected.description)}</p>
              <div className="catalog-actions">
                <Button variant={preview ? "secondary" : "primary"} onClick={() => void review()} disabled={busy}>
                  {busy ? t("catalog.working") : t("catalog.review")}
                </Button>
                {isInstalled(selected.id) && (
                  <Button variant="danger" onClick={() => void remove()} disabled={busy}>
                    {t("catalog.remove")}
                  </Button>
                )}
              </div>
            </>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {message && (
            <p className="catalog-done" role="status">
              {message}
            </p>
          )}

          {preview && (
            <div className="catalog-review">
              <p className="catalog-note">
                {t("catalog.from", { repo: preview.repo, commit: preview.commit.slice(0, 7) })}{" "}
                <a href={preview.sourceUrl} target="_blank" rel="noreferrer">
                  {t("catalog.source")}
                </a>
              </p>
              {scripts.length > 0 && <p className="catalog-warning">{t("catalog.scripts", { list: scripts.join(", ") })}</p>}
              {preview.commands.length > 0 && <p className="catalog-warning">{t("catalog.commands", { list: preview.commands.join(" · ") })}</p>}
              {preview.envVars.length > 0 && <p className="catalog-warning">{t("catalog.envVars", { list: preview.envVars.join(", ") })}</p>}
              {preview.type === "hook" && <p className="catalog-note">{t("catalog.hookScope")}</p>}
              {preview.replacesEarlierHooks && <p className="catalog-note">{t("catalog.hookReplaced")}</p>}
              {preview.toEdit.length > 0 && <p className="catalog-note">{t("catalog.toEdit", { list: preview.toEdit.join(", ") })}</p>}
              {preview.ownedBy && <p className="catalog-warning">{t("catalog.ownedBy", { id: preview.ownedBy })}</p>}
              <p className="catalog-note">{t("catalog.worktrees")}</p>
              {(preview.probe || preview.sandbox) && (
              <CatalogTools key={preview.planId} planId={preview.planId} probe={preview.probe} sandbox={preview.sandbox} />
            )}

              <h4>{t("catalog.files", { count: preview.files.length })}</h4>
              {preview.files.map((f, i) => (
                <details key={f.path} className="catalog-file" open={i === 0}>
                  <summary>
                    <code>{f.path}</code>
                    <span>
                      {f.merge
                        ? t("catalog.fileMerge")
                        : preview.conflicts.includes(f.path)
                          ? t("catalog.fileReplaces")
                          : f.isNew
                            ? t("catalog.fileNew")
                            : t("catalog.fileSame")}
                    </span>
                  </summary>
                  {f.text === null ? <p className="catalog-note">{t("catalog.binary", { size: f.size })}</p> : <pre>{f.text}</pre>}
                  {f.previousText !== null && (
                    <>
                      <p className="catalog-note">{t("catalog.current")}</p>
                      <pre>{f.previousText}</pre>
                    </>
                  )}
                </details>
              ))}

              <div className="catalog-consent">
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
                <div className="catalog-actions">
                  <Button
                    className="catalog-install"
                    variant="primary"
                    onClick={() => void install()}
                    disabled={busy || !accepted || !!preview.ownedBy || (preview.conflicts.length > 0 && !replace)}
                  >
                    {t("catalog.install")}
                  </Button>
                  {preview.type === "agent" && (
                    <Button className="catalog-role" onClick={() => void saveRole()} disabled={busy || !accepted}>
                      {t("catalog.saveRole")}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
        </>
      )}
    </Modal>
  );
}
