import { useEffect, useState, useSyncExternalStore } from "react";
import { LockClosedIcon } from "@heroicons/react/20/solid";
import { useGateway } from "@yggdrasil/client-web";
import { useI18n } from "../../i18n/index.js";
import { Button } from "../../ui/index.js";
import { SettingsGroup } from "../layout.js";
import { ipcErrorMessage } from "../../home/cloneRepo.js";
import { githubDeviceFlow } from "./githubDeviceFlow.js";

type GithubStatus = { connected: boolean; login?: string; connectedAt?: number };
type Repo = { fullName: string; name: string; description: string | null; private: boolean; fork: boolean; cloneUrl: string; updatedAt: string };

// An immediate action, not part of SettingsView's batched Save. The wait for the
// user's authorization lives in githubDeviceFlow.ts so it outlasts this section.
export function GithubConnector() {
  const { t } = useI18n();
  const { call } = useGateway();
  const [status, setStatus] = useState<GithubStatus | null>(null);
  const flow = useSyncExternalStore(githubDeviceFlow.subscribe, githubDeviceFlow.get);
  const busy = flow.phase === "starting" || flow.phase === "waiting";
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [repos, setRepos] = useState<Repo[] | null>(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [cloning, setCloning] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const fail = (err: unknown) => setError(err instanceof Error ? err.message : String(err));

  const loadStatus = async () => {
    try {
      setStatus(await call<GithubStatus>("connectors.github.status"));
    } catch (err) {
      fail(err);
    }
  };

  // On arriving, and again when a wait that may have finished elsewhere ends.
  useEffect(() => {
    if (flow.phase === "connected") setRepos(null);
    void loadStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow.phase === "connected"]);

  const loadRepos = async (nextPage: number) => {
    setLoadingRepos(true);
    try {
      const res = await call<{ repos: Repo[]; hasMore: boolean }>("connectors.github.listRepos", { page: nextPage, perPage: 30 });
      setRepos((prev) => (nextPage === 1 ? res.repos : [...(prev ?? []), ...res.repos]));
      setPage(nextPage);
      setHasMore(res.hasMore);
    } catch (err) {
      fail(err);
    } finally {
      setLoadingRepos(false);
    }
  };

  useEffect(() => {
    if (status?.connected && repos === null) void loadRepos(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.connected]);

  const connect = () => {
    setError(null);
    setNotice(null);
    setCopied(false);
    void githubDeviceFlow.start(call, (url) => window.open(url));
  };

  const copyCode = async (code: string) => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
  };

  const flowError = flow.phase === "failed" ? (flow.error ?? t("set.connectors.githubExpired")) : null;

  const disconnect = async () => {
    githubDeviceFlow.cancel();
    try {
      await call("connectors.github.disconnect");
      setRepos(null);
      await loadStatus();
    } catch (err) {
      fail(err);
    }
  };

  const clone = async (repo: Repo) => {
    setError(null);
    setNotice(null);
    const parentDir = await window.yggdrasil.dialog.openDirectory();
    if (!parentDir) return;
    setCloning(repo.fullName);
    try {
      // Same path as Home → "Clone repository": clone, register and open it as a project.
      const project = await window.yggdrasil.projects.cloneRepo({ url: repo.cloneUrl, parentDir });
      setNotice(t("set.connectors.cloned", { repo: repo.fullName, path: project.path }));
    } catch (err) {
      setError(ipcErrorMessage(err));
    } finally {
      setCloning(null);
    }
  };

  return (
    <SettingsGroup title="GitHub">
      <div className="set-row">
        <div className="set-row-text">
          <p className="set-hint">
            {status === null && t("set.connectors.loading")}
            {status && !status.connected && t("set.connectors.notConnected")}
            {status?.connected &&
              t("set.connectors.githubConnectedAs", {
                login: status.login ?? "?",
                since: status.connectedAt ? t("set.connectors.since", { date: new Date(status.connectedAt).toLocaleDateString() }) : "",
              })}
          </p>
        </div>
        {status?.connected ? (
          <Button variant="danger" onClick={() => void disconnect()}>
            {t("set.connectors.disconnect")}
          </Button>
        ) : (
          <Button onClick={connect} disabled={busy}>
            {busy ? t("set.connectors.waiting") : t("set.connectors.connect")}
          </Button>
        )}
      </div>

      {(error ?? flowError) && <p className="set-block error">{error ?? flowError}</p>}
      {notice && <p className="set-block muted">{notice}</p>}

      {flow.phase === "waiting" && !status?.connected && (
        <div className="set-block">
          <p className="muted">
            {t("set.connectors.githubEnter")} <strong>{flow.userCode}</strong>
            {t("set.connectors.githubAt", { uri: flow.verificationUri })}
          </p>
          <div className="set-line">
            <Button size="sm" onClick={() => void copyCode(flow.userCode)}>
              {copied ? t("set.connectors.githubCopied") : t("set.connectors.githubCopy")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => githubDeviceFlow.cancel()}>
              {t("set.connectors.githubCancel")}
            </Button>
          </div>
        </div>
      )}

      {status?.connected && repos && (
        <ul className="set-block github-repos">
          {repos.map((repo) => (
            <li key={repo.fullName} className="github-repo">
              <span className="github-repo-text">
                <span className="github-repo-name">
                  <span className="github-repo-fullname">{repo.fullName}</span>
                  {repo.private && (
                    <span className="home-clone-badge">
                      <LockClosedIcon className="hero-icon" /> {t("home.clone.private")}
                    </span>
                  )}
                  {repo.fork && <span className="home-clone-badge">{t("home.clone.fork")}</span>}
                </span>
                {repo.description && (
                  <span className="github-repo-desc" title={repo.description}>
                    {repo.description}
                  </span>
                )}
              </span>
              <Button size="sm" onClick={() => void clone(repo)} disabled={cloning !== null}>
                {cloning === repo.fullName ? t("set.connectors.cloning") : t("set.connectors.clone")}
              </Button>
            </li>
          ))}
          {repos.length === 0 && <li className="muted">{t("set.connectors.noRepos")}</li>}
        </ul>
      )}
      {status?.connected && hasMore && (
        <div className="set-block">
          <Button onClick={() => void loadRepos(page + 1)} disabled={loadingRepos}>
            {loadingRepos ? t("set.connectors.loadingMore") : t("set.connectors.loadMore")}
          </Button>
        </div>
      )}
    </SettingsGroup>
  );
}
