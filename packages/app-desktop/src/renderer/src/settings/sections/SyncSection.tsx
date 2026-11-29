import { useState } from "react";
import { useI18n } from "../../i18n/index.js";
import { Button, Input, Select } from "../../ui/index.js";
import { SettingRow, SettingsGroup } from "../layout.js";
import type { MyShareSummary, PluginScope, ResourceRef, SyncSettings } from "../../types.js";

type Props = {
  syncSettings: SyncSettings;
  setSyncSettings: (settings: SyncSettings) => void;
};

type JoinKind = "notes-file" | "plugin-storage-key";

/**
 * Server URL for the deployed @yggdrasil/sync-server, plus the
 * "Unirse a un recurso compartido" flow: paste an invite code, decide where
 * it lands locally (a notes/ file or a plugin's storage key), and attach it
 * — see main/syncEngine.ts's redeemInviteAndAttach. The owner-side "Compartir…"
 * action lives next to the resource itself (FileTreeContextMenu for notes,
 * PluginContextMenu for a plugin like kanban), not here.
 */
export function SyncSection({ syncSettings, setSyncSettings }: Props) {
  const { t } = useI18n();
  const [code, setCode] = useState("");
  const [memberName, setMemberName] = useState("");
  const [kind, setKind] = useState<JoinKind>("notes-file");
  const [relativePath, setRelativePath] = useState("");
  const [pluginScope, setPluginScope] = useState<PluginScope>("global");
  const [pluginId, setPluginId] = useState("kanban");
  const [storageKey, setStorageKey] = useState(`kanban_board_${window.yggdrasil.projectId ?? ""}`);
  const [joinResult, setJoinResult] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  const [shares, setShares] = useState<MyShareSummary[] | null>(null);
  const [sharesError, setSharesError] = useState<string | null>(null);

  const loadShares = async () => {
    setSharesError(null);
    try {
      setShares(await window.yggdrasil.sync.listMyShares());
    } catch (err) {
      setSharesError(err instanceof Error ? err.message : String(err));
    }
  };

  const join = async () => {
    setJoining(true);
    setJoinError(null);
    setJoinResult(null);
    try {
      const projectId = window.yggdrasil.projectId ?? "";
      const ref: ResourceRef =
        kind === "notes-file"
          ? { resourceType: "notes-file", projectId, relativePath }
          : { resourceType: "plugin-storage-key", projectId, scope: pluginScope, pluginId, storageKey };
      await window.yggdrasil.sync.redeemInvite(code.trim(), memberName.trim(), ref);
      setJoinResult(kind === "notes-file" ? t("set.sync.joinedNote", { path: relativePath }) : t("set.sync.joinedBoard", { id: pluginId }));
      setCode("");
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : String(err));
    } finally {
      setJoining(false);
    }
  };

  return (
    <>
      <p className="set-group-intro settings-lead">{t("set.sync.intro")}</p>

      <SettingsGroup title={t("set.sync.groupServer")}>
        <SettingRow label={t("set.sync.serverUrl")}>
          {(ids) => <Input {...ids} type="text" value={syncSettings.serverUrl ?? ""} onChange={(e) => setSyncSettings({ ...syncSettings, serverUrl: e.target.value.trim() })} placeholder={t("set.sync.serverUrlPh")} />}
        </SettingRow>
        <SettingRow label={t("set.sync.yourName")}>
          {(ids) => <Input {...ids} type="text" value={syncSettings.ownerName ?? ""} onChange={(e) => setSyncSettings({ ...syncSettings, ownerName: e.target.value })} placeholder={t("set.sync.yourNamePh")} />}
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup title={t("set.sync.joinTitle")} intro={t("set.sync.joinIntro")}>
        <div className="set-row">
          <span className="set-label">{t("set.sync.kind")}</span>
          <div className="set-choices" role="group" aria-label={t("set.sync.kind")}>
            <Button variant={kind === "notes-file" ? "primary" : "secondary"} aria-pressed={kind === "notes-file"} onClick={() => setKind("notes-file")}>
              {t("set.sync.kindNote")}
            </Button>
            <Button variant={kind === "plugin-storage-key" ? "primary" : "secondary"} aria-pressed={kind === "plugin-storage-key"} onClick={() => setKind("plugin-storage-key")}>
              {t("set.sync.kindBoard")}
            </Button>
          </div>
        </div>

        {kind === "notes-file" ? (
          <SettingRow label={t("set.sync.saveAs")}>
          {(ids) => <Input {...ids} type="text" value={relativePath} onChange={(e) => setRelativePath(e.target.value)} placeholder={"roadmap.md"} />}
        </SettingRow>
        ) : (
          <>
            <SettingRow label={t("set.sync.scope")}>
              {(ids) => (
                <Select {...ids} value={pluginScope} onChange={(e) => setPluginScope(e.target.value as PluginScope)}>
                  <option value="global">{t("set.sync.scopeGlobal")}</option>
                  <option value="project">{t("set.sync.scopeProject")}</option>
                </Select>
              )}
            </SettingRow>
            <SettingRow label={t("set.sync.pluginId")}>
          {(ids) => <Input {...ids} type="text" value={pluginId} onChange={(e) => setPluginId(e.target.value)} placeholder={"kanban"} />}
        </SettingRow>
            <SettingRow label={"Storage key"}>
          {(ids) => <Input {...ids} type="text" value={storageKey} onChange={(e) => setStorageKey(e.target.value)} />}
        </SettingRow>
          </>
        )}

        <SettingRow label={t("set.sync.inviteCode")}>
          {(ids) => <Input {...ids} type="text" value={code} onChange={(e) => setCode(e.target.value)} placeholder={t("set.sync.inviteCodePh")} />}
        </SettingRow>
        <SettingRow label={t("set.sync.memberName")}>
          {(ids) => <Input {...ids} type="text" value={memberName} onChange={(e) => setMemberName(e.target.value)} />}
        </SettingRow>

        <div className="set-block set-line">
          <Button
            disabled={joining || !code.trim() || !memberName.trim() || (kind === "notes-file" ? !relativePath.trim() : !pluginId.trim() || !storageKey.trim())}
            onClick={() => void join()}
          >
            {joining ? t("set.sync.joining") : t("set.sync.join")}
          </Button>
          {joinResult && <span className="ok">{joinResult}</span>}
          {joinError && <span className="error">{joinError}</span>}
        </div>
      </SettingsGroup>

      <SettingsGroup
        title={t("set.sync.mine")}
        aside={
          <Button size="sm" variant="ghost" onClick={() => void loadShares()}>
            {shares === null ? t("set.sync.load") : t("set.sync.refresh")}
          </Button>
        }
      >
        {sharesError && <p className="set-block error">{sharesError}</p>}
        {shares === null && !sharesError && <p className="set-block muted">{t("set.sync.notLoaded")}</p>}
        {shares && shares.length === 0 && <p className="set-block muted">{t("set.sync.none")}</p>}
        {shares && shares.length > 0 && (
          <ul className="set-block sync-share-list">
            {shares.map((s) => (
              <li key={s.id}>
                <code>{s.resourceKey}</code> —{" "}
                {t("set.sync.shareMeta", {
                  type: s.resourceType === "notes-file" ? t("set.sync.typeNote") : t("set.sync.typePlugin"),
                  version: s.version,
                  members: t(s.memberCount === 1 ? "set.sync.memberOne" : "set.sync.memberMany", { count: s.memberCount }),
                  role: s.role,
                })}
              </li>
            ))}
          </ul>
        )}
      </SettingsGroup>
    </>
  );
}
