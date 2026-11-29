import { useCallback, useEffect, useMemo, useState } from "react";
import { CatalogModal } from "../../catalog/CatalogModal.js";
import { useI18n } from "../../i18n/index.js";
import { Button, Input } from "../../ui/index.js";
import { SettingRow, SettingsGroup } from "../layout.js";
import type { SkillInfo } from "../../types.js";

const FOLD_ABOVE = 8;

/**
 * Registry of the skills Claude Code would see in this project: the
 * project's own (.claude/skills), the user's (~/.claude/skills) and those
 * from installed plugins (read-only — they're owned by the plugin). Read
 * from disk by main/skills.ts each time the section mounts or refreshes.
 */
export function SkillsSection() {
  const { t } = useI18n();
  const [skills, setSkills] = useState<SkillInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setSkills(await window.yggdrasil.skills.list());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const visible = (skills ?? []).filter(
      (s) => !q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q),
    );
    const byTitle = new Map<string, SkillInfo[]>();
    for (const skill of visible) {
      const title =
        skill.scope === "project"
          ? t("set.skills.scopeProject")
          : skill.scope === "user"
            ? t("set.skills.scopeUser")
            : t("set.skills.scopePlugin", { plugin: skill.plugin ?? "" });
      byTitle.set(title, [...(byTitle.get(title) ?? []), skill]);
    }
    return [...byTitle.entries()];
  }, [skills, query, t]);

  const open = async (skill: SkillInfo, reveal: boolean) => {
    const res = await window.yggdrasil.skills.open(skill.path, reveal);
    setMessage(res.opened ? null : (res.error ?? t("set.skills.openFail")));
  };

  const create = async () => {
    const res = await window.yggdrasil.skills.create(newName, newDescription);
    if (!res.ok) {
      setMessage(res.error);
      return;
    }
    setMessage(null);
    setCreating(false);
    setNewName("");
    setNewDescription("");
    await reload();
    void window.yggdrasil.skills.open(res.path, false);
  };

  return (
    <>
      <p className="set-group-intro">
        {t("set.skills.intro")} <code>~/.claude/skills</code>.
      </p>
      <div className="set-toolbar">
        <Input type="text" aria-label={t("set.skills.filterPh")} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("set.skills.filterPh")} />
        <Button onClick={() => void reload()}>{t("set.skills.refresh")}</Button>
        <Button onClick={() => setCreating((c) => !c)}>{t("set.skills.new")}</Button>
        <Button variant="primary" onClick={() => setCatalogOpen(true)}>
          {t("catalog.open")}
        </Button>
      </div>
      {catalogOpen && <CatalogModal onClose={() => setCatalogOpen(false)} onChanged={() => void reload()} />}

      {creating && (
        <SettingsGroup title={t("set.skills.new")}>
          <SettingRow label={t("set.skills.name")}>
            {(ids) => <Input {...ids} type="text" autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="code-review" />}
          </SettingRow>
          <SettingRow stacked label={t("set.skills.desc")}>
            {(ids) => <Input {...ids} type="text" value={newDescription} onChange={(e) => setNewDescription(e.target.value)} placeholder={t("set.skills.descPh")} />}
          </SettingRow>
          <div className="set-block">
            <Button variant="primary" onClick={() => void create()} disabled={!newName.trim()}>
              {t("set.skills.create")}
            </Button>
          </div>
        </SettingsGroup>
      )}

      {message && <p className="error">{message}</p>}
      {error && <p className="error">{error}</p>}
      {skills === null && !error && <p className="muted">{t("set.skills.reading")}</p>}
      {skills !== null && groups.length === 0 && <p className="muted">{t("set.skills.noMatch")}</p>}

      {/* Long groups start folded; filtering opens whatever matched. */}
      {groups.map(([title, items]) => (
        <details key={`${title}:${query ? "filtered" : "all"}`} className="skill-group" open={!!query || items.length <= FOLD_ABOVE}>
          <summary>
            <h4>{title}</h4>
            <span className="muted">{items.length}</span>
          </summary>
          {items.map((skill) => (
            <div key={skill.path} className="skill-row">
              <div className="skill-row-main">
                <strong>{skill.name}</strong>
                <span className="muted skill-row-desc" title={skill.description}>
                  {skill.description || t("set.skills.noDesc")}
                </span>
                <span className="muted skill-row-path" title={skill.path}>
                  {skill.path}
                </span>
              </div>
              <div className="skill-row-actions">
                <Button size="sm" onClick={() => void open(skill, false)}>
                  {t("set.skills.open")}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void open(skill, true)}>
                  {t("set.skills.reveal")}
                </Button>
              </div>
            </div>
          ))}
        </details>
      ))}
    </>
  );
}
