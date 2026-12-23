import type { QueueSource } from "./paneQueue.js";
import type { SubmitResult, SubmitWhen } from "./paneQueueHost.js";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { BrowserWindow } from "electron";
import {
  createTerminal,
  findTerminalIdByPid,
  getFlowNodeId,
  listTerminals,
  readTerminalOutput,
  setFlowNodeId,
  submitToTerminal,
  terminalExists,
  writeToTerminal,
} from "./terminals.js";
import { readAgentTeams, recordAutoCapturedNode } from "./agentTeams.js";
import { createAppWorktree, repoToplevel, slugifyWorktreeName, type CreatedWorktree } from "@yggdrasil/git-worktrees";
import { parseWorktreeOption } from "./worktreeOption.js";
import { composeSpecContext, resolveSpecFile } from "./paneSpec.js";
import { readJsonBody, sendJson, WorktreeError } from "./paneControl/http.js";
import { handlePaneRoutes, type AttentionSink } from "./paneControl/paneRoutes.js";
import { handleBrowserRoutes, type BrowserTabBridge, type CodeCommentsBridge } from "./paneControl/browserRoutes.js";
import { handlePluginRoutes, type PluginsBridge, type EditorsBridge } from "./paneControl/pluginRoutes.js";
import { handleDesktopRoutes } from "./paneControl/desktopRoutes.js";
import { handleWorkspaceRoutes } from "./paneControl/workspaceRoutes.js";

const execFileAsync = promisify(execFile);

/**
 * A `claude` pane's MCP shim reports its own `process.ppid` — but that's
 * only claude's own pid, one hop above the *pty's* tracked pid whenever
 * claude was started by a human typing `claude` inside a plain shell pane
 * (the pty's proc is the shell, claude is the shell's child, the shim is
 * claude's child — two hops from the tracked pid, not one). Walk up via
 * `ps` until a pid matches a tracked pane or the chain runs out. macOS/Linux
 * only (`ps -o ppid=` — same "accepted Windows gap" posture as terminals.ts's
 * other platform-specific bits); on win32 this just checks the given pid.
 */
async function findTerminalIdByPidAncestry(pid: number, maxHops = 6): Promise<string | undefined> {
  let current = pid;
  for (let hop = 0; hop <= maxHops; hop++) {
    const found = findTerminalIdByPid(current);
    if (found) return found;
    if (process.platform === "win32" || current <= 1) return undefined;
    try {
      const { stdout } = await execFileAsync("ps", ["-o", "ppid=", "-p", String(current)]);
      const parent = Number(stdout.trim());
      if (!Number.isFinite(parent) || parent === current) return undefined;
      current = parent;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export type PaneControlHandle = {
  url: string;
  token: string;
  shutdown: () => void;
  /** Latest Claude Code rate-limit sample reported via POST /statusline, if any yet — see getRateLimits below. */
  getRateLimits: () => RateLimitsPayload | undefined;
  /** Same listing as GET /panes — exposed directly so panes:list (IPC, for ygg.panes.list) and the plugins MCP shim don't need to go over this server's own loopback HTTP just to reach code running in this same process. */
  listPanes: () => Promise<{ panes: PaneSummary[] }>;
  /** Same as POST /panes — see createPane below. */
  createPane: (spec: CreatePaneSpec) => Promise<{ id: string; worktree?: CreatedWorktree }>;
  /** Same as POST /panes/:id/write — see writePane below. */
  writePane: (
    id: string,
    text: string,
    pressEnter: boolean,
    sourcePaneId?: string,
    meta?: { source?: QueueSource; when?: SubmitWhen },
  ) => Promise<SubmitResult>;
  /** Recent plain-text output of a live pane (undefined if it is gone) — what the cross-project workspace reads through. */
  readPane: (id: string, maxChars: number) => string | undefined;
};

/**
 * What the /workspace/* routes call into (main/index.ts wires it to the
 * WorkspaceBroker for *this* project). Each method throws a WorkspaceError whose
 * message and status go straight back to the calling agent.
 */
export type WorkspaceBridge = {
  projects: () => Promise<Array<{ id: string; name: string; open: boolean }>>;
  panes: (project: string) => Promise<Array<{ id: string; title: string }>>;
  read: (project: string, pane: string, maxChars?: number) => Promise<string>;
  write: (project: string, pane: string, text: string, fromPaneTitle?: string) => Promise<void>;
};

export type RateLimitWindow = { usedPercentage: number; resetsAt: number };
/** Mirrors renderer/src/types.ts's RateLimitsPayload — see statuslineBridge.ts for where these values come from. */
export type RateLimitsPayload = { fiveHour?: RateLimitWindow; sevenDay?: RateLimitWindow };

type PaneRecord = { id: string; title: string; cwd: string; createdAt: number; sessionKey?: string; command?: string };

/** Same shape as the internal PaneRecord — the merged (own registry + live terminals) listing GET /panes and listPanes() both return. */
export type PaneSummary = PaneRecord;

export type CreatePaneSpec = {
  cwd?: string;
  title?: string;
  command?: string;
  args?: string[];
  /** Becomes this pane's --append-system-prompt context (a "claude" pane only) — never a submitted prompt, see doCreatePane. */
  purpose?: string;
  /** Feature doc assigned to this pane (notes/features/x.md). Validated before the pane exists; the pane stays idle. */
  specPath?: string;
  /**
   * Run the pane in its own git worktree (<repo>/.yggdrasil/worktrees/<name>, branch ygg/<name>) instead of the
   * project folder. `true` derives the name from `title`; a string is used as the name. Not combinable with `cwd`.
   */
  worktree?: boolean | string;
  /** A task kept on the pane for its "Start task" button — never submitted by itself. Set by the app UI only (the MCP/HTTP route does not read it). */
  initialPrompt?: string;
  /** The *live* renderer-side pane id of the caller, if any — lets TerminalContainer.tsx split the new pane next to its actual source and lets the auto-capture Team recording resolve a stable source node. */
  sourcePaneId?: string;
};

const SYSTEM_PROMPT_SEPARATOR = "\n\n";

const DEFAULT_COLS = 120;
const DEFAULT_ROWS = 40;

/**
 * Local-only (127.0.0.1) HTTP API that the MCP stdio shim
 * (paneControlMcpShim.ts) proxies tool calls to, giving a `claude` pane's
 * agent a programmatic way to do what a human does with the Delegate button
 * (TerminalPane.tsx) or what `tmux send-keys`/`capture-pane` give it in a
 * bare terminal: spawn sibling panes, type into them, and read their output.
 *
 * Panes created here run in this process's `terminals` map (main/terminals.ts)
 * exactly like a UI-launched pane, AND get pushed into the renderer's pane
 * tree via a "pane:created" event — the renderer attaches to the already-live
 * pty (TerminalPane's `attach` leaf field) rather than spawning its own, so
 * the same process the agent is controlling is what's drawn on screen.
 *
 * createPane/writePane/listPanes below are also called directly (no HTTP
 * round trip) by main/index.ts's panes:* IPC handlers (a plugin's
 * ygg.panes.* calls, see pluginHost.ts). The /plugins/* routes (paneControl/pluginRoutes.ts) are the
 * plugins MCP shim's transport instead — same port/token as everything else
 * here, no second server, mirroring how documentsControlMcpShim.ts reuses
 * nothing while paneControlMcpShim.ts reuses this one.
 */
export async function startPaneControlServer(
  projectId: string,
  projectPath: string,
  getWindow: () => BrowserWindow | undefined,
  browserTab: BrowserTabBridge,
  plugins: PluginsBridge,
  /** Backs POST /projects/create (the gateway's projects.create, used by the phone) — injected for the same reason as `plugins`: the project registry and window map live in main/index.ts. Rejects with a user-facing message on bad/duplicate names. */
  projects?: {
    create: (name: string) => Promise<{ id: string; name: string; path: string; port: number | null }>;
  },
  /** Backs the /workspace/* routes (agent access to other linked projects' panes). */
  workspace?: WorkspaceBridge,
  editors?: EditorsBridge,
  attention?: AttentionSink,
  codeComments?: CodeCommentsBridge,
): Promise<PaneControlHandle> {
  const token = randomBytes(24).toString("hex");
  const panes = new Map<string, PaneRecord>();
  let latestRateLimits: RateLimitsPayload | undefined;

  async function doListPanes(): Promise<{ panes: PaneSummary[] }> {
    // `panes` (this server's own Map) only ever gets entries from THIS
    // server's own doCreatePane below — a Team reloaded via the ordinary
    // Terminal-tab hydration path never touches it, so on its own list_panes
    // would come back empty for every pane the caller didn't personally just
    // create_pane. Merge in every live terminal (terminals.ts's own
    // registry, populated on every pane creation regardless of how) so a
    // reloaded orchestrator can actually rediscover its (reloaded) team —
    // falling back to a team-node name lookup by flowNodeId
    // (agent-teams.json) for ones this server never saw a title for.
    const known = new Set(panes.keys());
    // Only this project's ptys: the registry is process-wide, so without the
    // projectId check another open project's panes would leak into this list.
    const extra = listTerminals().filter((t) => t.projectId === projectId && !known.has(t.id));
    let teamNodeNames: Map<string, string> | undefined;
    if (extra.length > 0) {
      const teams = await readAgentTeams(projectPath);
      teamNodeNames = new Map(teams.flatMap((t) => t.nodes.map((n) => [n.id, n.name] as const)));
    }
    const merged = [
      ...panes.values(),
      ...extra.map((t) => ({
        id: t.id,
        title: (t.flowNodeId && teamNodeNames?.get(t.flowNodeId)) || t.label || t.id,
        cwd: projectPath,
        createdAt: 0,
        sessionKey: t.sessionKey,
        command: t.command,
      })),
    ];
    return { panes: merged };
  }

  /** Creates the worktree a pane will run in. `true` names it after the pane title, adding -2, -3... if that is taken. */
  async function createPaneWorktree(option: true | string, title: string): Promise<CreatedWorktree> {
    const repo = await repoToplevel(projectPath);
    if (!repo) throw new WorktreeError("create_pane: this project is not a git repository, so it has no worktrees");
    const attempt = async (name: string): Promise<CreatedWorktree> => {
      try {
        return await createAppWorktree(repo, { name }, "create_pane");
      } catch (err) {
        throw new WorktreeError(err instanceof Error ? err.message : String(err));
      }
    };
    if (typeof option === "string") return attempt(option);
    const stem = slugifyWorktreeName(title) || "agent";
    let lastError: WorktreeError | undefined;
    for (let n = 1; n <= 20; n++) {
      try {
        return await attempt(n === 1 ? stem : `${stem}-${n}`);
      } catch (err) {
        if (!(err instanceof WorktreeError) || !/already (exists|used)/.test(err.message)) throw err;
        lastError = err;
      }
    }
    throw lastError ?? new WorktreeError("create_pane: could not find a free worktree name");
  }

  async function doCreatePane(spec: CreatePaneSpec): Promise<{ id: string; worktree?: CreatedWorktree }> {
    const id = randomUUID();
    const title = spec.title && spec.title.trim() ? spec.title : `agent-pane-${panes.size + 1}`;
    const worktreeOption = parseWorktreeOption(spec.worktree);
    if (worktreeOption && spec.cwd && spec.cwd.trim()) {
      throw new WorktreeError("create_pane: `worktree` and `cwd` cannot be combined — the worktree is the working directory");
    }
    const worktree = worktreeOption ? await createPaneWorktree(worktreeOption, title) : undefined;
    const cwd = worktree?.path ?? (spec.cwd && spec.cwd.trim() ? spec.cwd : projectPath);

    const command = spec.command;
    const rawArgs = spec.args;
    const purpose = spec.purpose && spec.purpose.trim() ? spec.purpose.trim() : undefined;
    const sourcePaneId = spec.sourcePaneId;

    // Validate first so a bad path never leaves a half-created pane behind
    // (throws SpecPathError; the HTTP handler maps it to 400).
    const resolvedSpec =
      spec.specPath && spec.specPath.trim() ? await resolveSpecFile(projectPath, spec.specPath) : undefined;

    // Server-enforced, not left to the calling agent's own judgment:
    // `purpose` always becomes this pane's --append-system-prompt context,
    // never a submitted prompt. Instantiating a pane must never trigger work
    // on its own — a submitted prompt (whether a bare positional or a
    // follow-up write_pane call right after creation) makes Claude Code
    // actually process a turn, which reads to the user as "it started
    // working" regardless of what the text says. Only an explicit later
    // write_pane (a real instruction, sent when there's actually one ready)
    // should do that — see the create_pane tool description in
    // paneControlMcpShim.ts.
    const systemPrompt = [purpose, resolvedSpec ? composeSpecContext(resolvedSpec.absolutePath) : undefined]
      .filter(Boolean)
      .join(SYSTEM_PROMPT_SEPARATOR);
    const args = command === "claude" && systemPrompt ? [...(rawArgs ?? []), "--append-system-prompt", systemPrompt] : rawArgs;

    createTerminal(
      { id, projectId, cwd, cols: DEFAULT_COLS, rows: DEFAULT_ROWS, command, args },
      undefined,
      (chunk, seq) => {
        const win = getWindow();
        if (win && !win.isDestroyed()) win.webContents.send("terminal:data", { id, chunk, seq });
      },
      (exitCode) => {
        panes.delete(id);
        const win = getWindow();
        if (win && !win.isDestroyed()) win.webContents.send("terminal:exit", { id, exitCode });
      },
    );
    panes.set(id, { id, title, cwd, createdAt: Date.now(), command });

    const win = getWindow();
    if (win && !win.isDestroyed()) {
      // sourcePaneId is the *live* renderer-side pane id of the caller (not
      // the stable flowNodeId substitution used below for Team bookkeeping)
      // — TerminalContainer.tsx needs it to split the new pane next to its
      // actual source rather than whatever pane happens to have UI focus.
      win.webContents.send("pane:created", { id, title, cwd, command, args, sourcePaneId, initialPrompt: spec.initialPrompt });
      if (resolvedSpec) win.webContents.send("pane:spec", { paneId: id, specPath: resolvedSpec.projectRelativePath });
    }

    // A stated purpose on a real `claude` pane is worth remembering — save
    // it into this project's auto-captured Team so it shows up next to
    // manually-designed ones, as context (its role/task is still recorded
    // and shown, e.g. in the Agent Flow canvas and the team-reload roster
    // note — just never auto-submitted as a prompt, see the args-building
    // comment above). Any other command has no AgentFlowHarness shape to
    // record itself as (only yggdrasil/claude/antigravity/omp/copilot
    // exist), so it's intentionally skipped.
    if (command === "claude" && purpose) {
      // Prefer the source pane's *stable* node id (carried on a reloaded
      // Team leaf as flowNodeId) over its fresh ephemeral pane id —
      // otherwise every reload of a saved Team would look like a brand-new
      // orchestrator here, splitting what should be one node's edges across
      // a growing set of look-alike duplicates.
      const source = sourcePaneId
        ? {
            id: getFlowNodeId(sourcePaneId) ?? sourcePaneId,
            name: panes.get(sourcePaneId)?.title ?? "Orchestrator",
          }
        : undefined;
      // A role this orchestrator already has a node for reuses that node
      // (agentTeams.ts) — point the live pane at it, so its own sub-agents,
      // its write_pane edges and the canvas below all land on that one node
      // instead of a duplicate. A failed write only loses the bookkeeping,
      // never the pane itself.
      const nodeId = await recordAutoCapturedNode(
        projectPath,
        { id, name: title, initialPrompt: purpose, specPath: resolvedSpec?.projectRelativePath },
        source,
      ).catch(() => id);
      if (nodeId !== id) setFlowNodeId(id, nodeId);
      // Live mirror for whichever Agent Flow canvas is open right now —
      // recordAutoCapturedNode above only persists to agent-teams.json,
      // invisible until the user manually reopens that team. This lets
      // AgentFlowView.tsx (if mounted) drop the new node + its edge from the
      // spawning node straight onto the canvas as it happens, same "role
      // becomes context, never an auto-submitted prompt" node shape
      // recordAutoCapturedNode's own upsertTeamNode builds.
      if (win && !win.isDestroyed()) {
        win.webContents.send("agentFlow:autoCapture", {
          node: { id: nodeId, name: title, initialPrompt: purpose, specPath: resolvedSpec?.projectRelativePath },
          source,
        });
      }
    }

    return worktree ? { id, worktree } : { id };
  }

  async function doWritePane(
    id: string,
    text: string,
    pressEnter: boolean,
    sourcePaneId?: string,
    meta: { source?: QueueSource; when?: SubmitWhen } = {},
  ): Promise<SubmitResult> {
    if (!terminalExists(id)) throw new Error("unknown pane id");
    let result: SubmitResult = { queued: false };
    if (pressEnter) {
      // A message to submit: one bracketed paste once the app is ready, then
      // Enter as its own keystroke once the app has taken the paste in — a
      // fixed-delay Enter could submit a long message only partly (see
      // terminalSubmit.ts). Without Enter it's raw input (keys, "y", control
      // characters) and must stay unbracketed.
      // A busy claude pane queues it (paneQueueHost.ts): the source labels it in the pane's queue list.
      result = await submitToTerminal(id, text, undefined, {
        source: meta.source ?? (sourcePaneId ? { kind: "orchestrator", paneId: sourcePaneId } : { kind: "app" }),
        when: meta.when,
      });
    } else {
      writeToTerminal(id, text);
    }

    // Live "who's talking to whom" pulse for AgentFlowCanvas — same stable-
    // flowNodeId resolution as doCreatePane's own sourcePaneId handling
    // above, so this lines up with whatever AgentFlowEdge.from/.to values
    // are actually on the canvas (ephemeral pane ids only match right after
    // creation, never across a reload).
    if (sourcePaneId) {
      const win = getWindow();
      if (win && !win.isDestroyed()) {
        win.webContents.send("agentFlow:communication", {
          from: getFlowNodeId(sourcePaneId) ?? sourcePaneId,
          to: getFlowNodeId(id) ?? id,
        });
      }
    }
    return result;
  }

  async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.headers.authorization !== `Bearer ${token}`) {
      sendJson(res, 401, { error: "unauthorized" });
      return;
    }

    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const parts = url.pathname.split("/").filter(Boolean);

    try {
      if (req.method === "GET" && parts.length === 1 && parts[0] === "whoami") {
        // Lets a shim self-identify via process ancestry (its own
        // process.ppid) rather than an env var, whose survival through the
        // `claude` CLI's own MCP-server spawn is unverified — see
        // terminals.ts's findTerminalIdByPid for why this is more reliable.
        const pid = Number(url.searchParams.get("pid"));
        const paneId = Number.isFinite(pid) ? await findTerminalIdByPidAncestry(pid) : undefined;
        if (!paneId) {
          sendJson(res, 404, { error: "no pane found for that pid" });
          return;
        }
        sendJson(res, 200, { paneId, title: panes.get(paneId)?.title });
        return;
      }

      if (req.method === "POST" && parts.length === 2 && parts[0] === "projects" && parts[1] === "create") {
        if (!projects) {
          sendJson(res, 501, { error: "project creation not available" });
          return;
        }
        const body = await readJsonBody(req);
        try {
          sendJson(res, 200, await projects.create(typeof body.name === "string" ? body.name : ""));
        } catch (err) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : "could not create project" });
        }
        return;
      }

      if (req.method === "POST" && parts.length === 1 && parts[0] === "statusline") {
        // Posted by statuslineBridge.ts on every Claude Code status tick,
        // from whichever `claude` pane happens to be running in this
        // project — the rate limit itself is account-wide, not per-pane, so
        // the most recent sample from any pane is exactly "current".
        const body = await readJsonBody(req);
        const rateLimits = body as RateLimitsPayload;
        if (rateLimits.fiveHour || rateLimits.sevenDay) {
          latestRateLimits = rateLimits;
          const win = getWindow();
          if (win && !win.isDestroyed()) win.webContents.send("statusline:update", rateLimits);
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      // Everything else is grouped by its first path segment (paneControl/).
      const request = { req, res, url, parts };
      const paneRoutes = () =>
        handlePaneRoutes({ projectId, projectPath, getWindow, attention, doListPanes, doCreatePane, doWritePane }, request);
      const browserRoutes = () => handleBrowserRoutes({ projectPath, getWindow, browserTab, codeComments }, request);
      const pluginRoutes = () => handlePluginRoutes({ plugins, editors }, request);
      const groups = new Map<string, () => Promise<boolean>>([
        ["panes", paneRoutes],
        ["view", paneRoutes],
        ["attention", paneRoutes],
        ["browser", browserRoutes],
        ["code", browserRoutes],
        ["plugins", pluginRoutes],
        ["editors", pluginRoutes],
        ["desktop", () => handleDesktopRoutes(request)],
        ["workspace", () => handleWorkspaceRoutes({ workspace, doListPanes }, request)],
      ]);
      if (await groups.get(parts[0] ?? "")?.()) return;

      sendJson(res, 404, { error: "not found" });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : "internal error" });
    }
  }

  const server = createServer((req, res) => {
    void handleRequest(req, res);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  return {
    url: `http://127.0.0.1:${port}`,
    token,
    shutdown: () => server.close(),
    getRateLimits: () => latestRateLimits,
    listPanes: doListPanes,
    createPane: doCreatePane,
    writePane: doWritePane,
    readPane: (id, maxChars) => (terminalExists(id) ? readTerminalOutput(id, maxChars) : undefined),
  };
}
