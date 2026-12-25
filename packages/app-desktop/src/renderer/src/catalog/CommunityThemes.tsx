import { useEffect, useMemo, useRef, useState } from "react";
import { applyTheme } from "@yggdrasil/ui-kit";
import { useI18n } from "../i18n/index.js";
import { Button, Chip, Input } from "../ui/index.js";
import type { CommunityThemeEntry } from "../types.js";
import { settingsForTheme } from "../settings/themeSettings.js";
import { errorText } from "./errorText.js";

const swatches = ({ theme }: CommunityThemeEntry) => (
  <span className="appearance-swatches" aria-hidden>
    {[theme.bg, theme.surface, theme.text, theme.accent].map((color, i) => (
      <span key={i} style={{ background: color }} />
    ))}
  </span>
);

/** The themes people shared. A theme is only colors, so applying one needs no review: it is also kept in "My themes". */
export function CommunityThemes({ focusId }: { focusId?: string | null }) {
  const { t } = useI18n();
  const tr = useRef(t);
  tr.current = t;
  const [entries, setEntries] = useState<CommunityThemeEntry[] | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<CommunityThemeEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    void window.yggdrasil.packages.communityThemes().then((res) => {
      if (stale) return;
      if (res.ok) {
        setEntries(res.value);
        // Arrived from a link on the website: show that theme. Applying it still takes a click.
        const wanted = focusId ? res.value.find((e) => e.id === focusId) : undefined;
        if (wanted) setSelected(wanted);
      } else {
        setEntries([]);
        setError(errorText(res, tr.current));
      }
    });
    return () => {
      stale = true;
    };
  }, [focusId]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (entries ?? []).filter((e) => !q || [e.id, e.name, e.description, e.author, ...e.tags].some((v) => v.toLowerCase().includes(q)));
  }, [entries, query]);

  const apply = async () => {
    if (!selected) return;
    setError(null);
    setMessage(null);
    setBusy(true);
    const res = await window.yggdrasil.packages.communityTheme(selected.id);
    setBusy(false);
    if (!res.ok) {
      setError(errorText(res, tr.current));
      return;
    }
    const settings = settingsForTheme(res.value.theme);
    applyTheme(settings);
    await window.yggdrasil.theme.set(settings);
    setMessage(t("community.themeApplied", { name: res.value.name }));
  };

  return (
    <>
      <p className="catalog-intro">{t("community.themesIntro")}</p>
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
                <span>{t("community.by", { author: e.author })}</span>
                {swatches(e)}
              </button>
            </li>
          ))}
        </ul>

        <div className="catalog-detail">
          {!selected && <p className="catalog-empty">{t("community.pickTheme")}</p>}
          {selected && (
            <>
              <div className="catalog-title">
                <h3>{selected.name}</h3>
                <Chip tone="neutral">v{selected.version}</Chip>
              </div>
              <p className="catalog-note">{t("community.by", { author: selected.author })}</p>
              <p className="catalog-description">{selected.description}</p>
              {swatches(selected)}
              {selected.tags.length > 0 && <p className="catalog-note">{t("community.tags", { list: selected.tags.join(", ") })}</p>}
              <p className="catalog-note">{t("community.themeReplaces")}</p>
              <div className="catalog-actions">
                <Button variant="primary" onClick={() => void apply()} disabled={busy}>
                  {busy ? t("community.reviewing") : t("set.themes.apply")}
                </Button>
                <a href={`https://github.com/mauriciorossdev/yggdrasil-community/tree/${selected.commit}/temas/${selected.id}`} target="_blank" rel="noreferrer">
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
    </>
  );
}
