import { useEffect, useRef, useState } from "react";
import { LockClosedIcon } from "@heroicons/react/20/solid";
import { useGateway } from "@yggdrasil/client-web";
import { useI18n } from "../../i18n/index.js";
import { Button } from "../../ui/index.js";
import { SettingsGroup } from "../layout.js";
import { ipcErrorMessage } from "../../home/cloneRepo.js";

type GithubStatus = { connected: boolean; login?: string; connectedAt?: number };
type DeviceStart = { deviceCode: string; userCode: string; verificationUri: string; expiresIn: number; interval: number };
type PollResult = { status: "authorized"; login: string } | { status: "pending"; interval?: number } | { status: "error"; error: string };
type Repo = { fullName: string; name: string; description: string | null; private: boolean; fork: boolean; cloneUrl: string; updatedAt: string };

// Own connect/poll cycle for the same reason ConnectorsSection's Google block
// has one — an immediate action, not part of SettingsView's batched Save.
export function GithubConnector() {
  const { t } = useI18n();
  const { call } = useGateway();
  const [status, setStatus] = useState<GithubStatus | null>(null);
  const [device, setDevice] = useState<DeviceStart | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [repos, setRepos] = useState<Repo[] | null>(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [cloning, setCloning] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const cancelled = useRef(false);

  const fail = (err: unknown) => setError(err instanceof Error ? err.message : String(err));

  const loadStatus = async () => {
    try {
      setStatus(await call<GithubStatus>("connectors.github.status"));
    } catch (err) {
      fail(err);
    }
  };

  useEffect(() => {
    void loadStatus();
    return () => {
      cancelled.current = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  const connect = async () => {
    setError(null);
    setNotice(null);
    cancelled.current = false;
    try {
      const d = await call<DeviceStart>("connectors.github.start");
      setDevice(d);
      window.open(d.verificationUri);
      let interval = Math.max(d.interval, 5) * 1000;
      const deadline = Date.now() + d.expiresIn * 1000;
      while (!cancelled.current && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, interval));
        if (cancelled.current) return;
        const res = await call<PollResult>("connectors.github.poll", { deviceCode: d.deviceCode });
        if (res.status === "authorized") {
          setDevice(null);
          setRepos(null);
          await loadStatus();
          return;
        }
        if (res.status === "error") throw new Error(res.error);
        if (res.interval) interval = res.interval * 1000;
      }
      throw new Error(t("set.connectors.githubExpired"));
    } catch (err) {
      fail(err);
      setDevice(null);
    }
  };

  const disconnect = async () => {
    cancelled.current = true;
    try {
      await call("connectors.github.disconnect");
      setRepos(null);
      setDevice(null);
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
            {status && !status.connected && !device && t("set.connectors.notConnected")}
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
          <Button onClick={() => void connect()} disabled={device !== null}>
            {device ? t("set.connectors.waiting") : t("set.connectors.connect")}
          </Button>
        )}
      </div>

      {error && <p className="set-block error">{error}</p>}
      {notice && <p className="set-block muted">{notice}</p>}

      {device && (
        <p className="set-block muted">
          {t("set.connectors.githubEnter")} <strong>{device.userCode}</strong>
          {t("set.connectors.githubAt", { uri: device.verificationUri })}
        </p>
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
