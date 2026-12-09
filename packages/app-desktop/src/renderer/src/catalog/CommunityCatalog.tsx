import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n/index.js";
import { Button, Chip, Input } from "../ui/index.js";
import type { CommunityEntry, CommunityReview, PackageInstallEntry } from "../types.js";
import { PackageImportReview } from "../plugins/PackageDialogs.js";
import { errorText } from "./errorText.js";

/**
 * The complementos people shared in the community repository. Choosing one downloads that exact version and opens the
 * same review as a package file: every file, the permissions, and nothing is installed until the notice is ticked.
 */
export function CommunityCatalog({ onChanged, focusId }: { onChanged?: () => void; focusId?: string | null }) {
  const { t } = useI18n();
  const tr = useRef(t);
  tr.current = t;
  const [entries, setEntries] = useState<CommunityEntry[] | null>(null);
  const [installs, setInstalls] = useState<PackageInstallEntry[]>([]);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<CommunityEntry | null>(null);
  const [review, setReview] = useState<CommunityReview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const reloadInstalls = useCallback(async () => setInstalls(await window.yggdrasil.packages.installs()), []);

  useEffect(() => {
    let stale = false;
    void window.yggdrasil.packages.communityList().then((res) => {
      if (stale) return;
      if (res.ok) {
        setEntries(res.value);
        // Arrived from a link on the website: show that item, nothing more. Installing still needs the review.
        const wanted = focusId ? res.value.find((e) => e.id === focusId) : undefined;
        if (wanted) setSelected(wanted);
      } else {
        setEntries([]);
        setError(errorText(res, tr.current));
      }
    });
    void reloadInstalls();
    return () => {
      stale = true;
    };
  }, [reloadInstalls, focusId]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (entries ?? []).filter((e) => !q || [e.id, e.name, e.description, e.author, ...e.tags].some((v) => v.toLowerCase().includes(q)));
  }, [entries, query]);
  const isInstalled = (id: string) => installs.some((i) => i.id === id && i.source);

  const open = async () => {
    if (!selected) return;
    setError(null);
    setMessage(null);
    setBusy(true);
    const res = await window.yggdrasil.packages.communityReview(selected.id);
    setBusy(false);
    if (res.ok) setReview(res.value);
    else setError(errorText(res, tr.current));
  };

  return (
    <>
      <p className="catalog-intro">{t("community.intro")}</p>
      <div className="catalog-filters">
        <Input type="text" autoFocus aria-label={t("catalog.search")} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("catalog.search")} />
      </div>
      <div className="catalog-body">
        <ul className="catalog-list">
          {entries === null && <li className="catalog-note">{t("catalog.loading")}</li>}
          {entries !== null && entries.length === 0 && !error && <li className="catalog-note">{t("community.empty")}</li>}
          {entries !== null && entries.length > 0 && matches.length === 0 && <li className="catalog-note">{t("catalog.none")}</li>}
          {matches.map((e) => (
            <li key={e.id}>
              <button type="button" aria-current={selected?.id === e.id} onClick={() => { setSelected(e); setError(null); setMessage(null); }}>
                <strong>{e.name}</strong>
                <span>
                  {t("community.by", { author: e.author })}
                  {isInstalled(e.id) ? ` · ${t("community.installed")}` : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>

        <div className="catalog-detail">
          {!selected && <p className="catalog-empty">{t("community.pick")}</p>}
          {selected && (
            <>
              <div className="catalog-title">
                <h3>{selected.name}</h3>
                <Chip tone="neutral">v{selected.version}</Chip>
                {isInstalled(selected.id) && <Chip tone="ready">{t("community.installed")}</Chip>}
              </div>
              <p className="catalog-note">{t("community.by", { author: selected.author })}</p>
              <p className="catalog-description">{selected.description}</p>
              <p className="catalog-note">{selected.permissions.length > 0 ? t("community.permissions", { list: selected.permissions.join(", ") }) : t("community.noPermissions")}</p>
              {selected.warnings.map((w) => (
                <p key={w} className="catalog-warning">
                  {w}
                </p>
              ))}
              {selected.tags.length > 0 && <p className="catalog-note">{t("community.tags", { list: selected.tags.join(", ") })}</p>}
              <div className="catalog-actions">
                <Button variant="primary" onClick={() => void open()} disabled={busy}>
                  {busy ? t("community.reviewing") : t("community.review")}
                </Button>
                <a href={`https://github.com/mauriciorossdev/yggdrasil-community/tree/${selected.commit}/complementos/${selected.id}`} target="_blank" rel="noreferrer">
                  {t("community.source")}
                </a>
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
        </div>
      </div>

      {review && (
        <PackageImportReview
          planId={review.planId}
          plan={review.plan}
          onClose={() => setReview(null)}
          onInstalled={(done) => {
            setReview(null);
            setMessage(done);
            void reloadInstalls();
            onChanged?.();
          }}
        />
      )}
    </>
  );
}
