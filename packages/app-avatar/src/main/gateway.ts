import { createRequire } from "node:module";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { join } from "node:path";
import { access, readFile, writeFile } from "node:fs/promises";
import { browserConfigPath } from "./browserLayout.js";
import { currentPluginPaths } from "./pluginPaths.js";

const require = createRequire(import.meta.url);

const HOST = "127.0.0.1";
const PROBE_TIMEOUT_MS = 800;
const BOOT_TIMEOUT_MS = 15_000;
const BOOT_POLL_INTERVAL_MS = 300;

export type GatewayHandle = {
  url: string;
  port: number;
  shutdown: () => void;
};

async function probeGateway(port: number): Promise<boolean> {
  try {
    const response = await fetch(`http://${HOST}:${port}/`, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (!response.ok) return false;
    const body = (await response.json()) as { service?: string };
    return body.service === "yggdrasil-gateway";
  } catch {
    return false;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Same free-port-probe tradeoff as app-desktop's gateway.ts — acceptable for a localhost single-instance desktop app. */
function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.on("error", reject);
    srv.listen(0, HOST, () => {
      const address = srv.address();
      if (address && typeof address === "object") {
        const port = address.port;
        srv.close(() => resolve(port));
      } else {
        srv.close();
        reject(new Error("failed to allocate a free port"));
      }
    });
  });
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Seeds the app's own gateway workspace on first run only (never overwrites
 * an existing config, so provider/agent edits made via Settings persist
 * across restarts). Points plugin discovery at this package's own
 * node_modules/@yggdrasil (pnpm workspace symlinks), same reasoning as
 * app-desktop's seedWorkspaceConfig.
 *
 * tool-system (filesystem/shell) and tool-mcp are enabled — the renderer has
 * a tool-approval UI (ApprovalBar) for tool-system's destructive tools, but
 * `harness.toolApproval: "never"` skips it entirely so the agent can run
 * commands/write files unattended (explicit user tradeoff: real autonomy —
 * iterate, run tests, fix, retry — over a click-to-confirm safety net).
 * tool-weather stays disabled — it's just a demo/reference tool, not useful
 * here. maxToolIterations raised from the harness default (8) since an
 * iterate-until-it-works loop (run → read output → adjust → retry) often
 * needs more than 8 tool calls in one turn.
 *
 * Also seeds an MCP server entry for @playwright/mcp (real headless Chrome,
 * spawned via npx on first use) — gives the agent actual internet access
 * (search, read pages) with no API key needed, unlike most "web search"
 * options. --isolated keeps the browser profile in-memory only (no
 * persistent cookies/logins across runs, not needed for search).
 */
export type AvatarGatewayOptions = {
  systemPrompt: string;
  desktopShimPath: string;
  docsDir: string;
};

function desktopControlServer(options: AvatarGatewayOptions) {
  return {
    transport: "stdio" as const,
    command: process.execPath,
    args: [options.desktopShimPath],
    env: {
      ELECTRON_RUN_AS_NODE: "1",
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      YGGDRASIL_AVATAR_DOCS_DIR: options.docsDir,
    },
  };
}

/** Room for the instructions, the tools and a web page: Ollama's own default is far smaller. */
const OLLAMA_CONTEXT = 32_768;

/** What the avatar used to seed: a browser nobody could see. Replaced; a hand-edited one is left alone. */
const HIDDEN_BROWSER_ARGS = ["-y", "@playwright/mcp@latest", "--headless", "--browser", "chrome", "--isolated"];

/** Opening and looking at pages changes nothing, so it runs without asking; clicking and typing ask. */
const BROWSING_TOOLS = [
  "browser_navigate",
  "browser_navigate_back",
  "browser_snapshot",
  "browser_find",
  "browser_tabs",
  "browser_wait_for",
  "browser_take_screenshot",
];

/** Code run in the page on the media that is playing, or the first one there is. */
function onMedia(change: string) {
  return {
    function: `async () => {
      const all = [...document.querySelectorAll("video, audio")];
      const media = all.find((m) => !m.paused) ?? all[0];
      if (!media) return "No video or audio on this page.";
      ${change}
      return { paused: media.paused, muted: media.muted, volume: Math.round(media.volume * 100) };
    }`,
  };
}

/** Pausing or turning a video down changes nothing that matters, and asking aloud to do it is in the way. */
const MEDIA_CONTROL = {
  tool: "browser_evaluate",
  description: "Pause, resume, mute or change the volume of the video or audio on the current browser page.",
  risk: "safe" as const,
  actions: {
    pause: onMedia("media.pause();"),
    play: onMedia("await media.play();"),
    volume_up: onMedia("media.muted = false; media.volume = Math.min(1, media.volume + 0.2);"),
    volume_down: onMedia("media.volume = Math.max(0, media.volume - 0.2);"),
    mute: onMedia("media.muted = true;"),
    unmute: onMedia("media.muted = false;"),
  },
};

/** Also, alone, what the avatar seeded before it placed the window. */
function visibleBrowserArgs(workspaceRoot: string): string[] {
  return ["-y", "@playwright/mcp@latest", "--browser", "chrome", "--user-data-dir", `${workspaceRoot}-browser`];
}

/** A visible Chrome with its own profile, kept outside the watched workspace so its files aren't readable there. */
function browserServer(workspaceRoot: string) {
  return {
    transport: "stdio" as const,
    command: "npx",
    args: [...visibleBrowserArgs(workspaceRoot), "--config", browserConfigPath(workspaceRoot)],
    toolRisk: Object.fromEntries(BROWSING_TOOLS.map((name) => [name, "safe" as const])),
    shortcuts: { media_control: MEDIA_CONTROL },
  };
}

const CLAUDE_AGENT_ID = "avatar-claude";

/** The same avatar run by the user's own Claude Code, signed in with their subscription. */
function claudeAgent(systemPrompt: string) {
  return { id: CLAUDE_AGENT_ID, label: "Avatar · Claude Code", provider: "claude-code", model: "default", harness: "claude-code", systemPrompt };
}

/** Keeps the app-owned parts of an existing config (avatar prompt, desktop-control server) current on every start. */
async function syncAvatarConfig(
  configPath: string,
  workspaceRoot: string,
  pluginSearchDir: string,
  options: AvatarGatewayOptions,
): Promise<void> {
  try {
    const raw = JSON.parse(await readFile(configPath, "utf8")) as {
      agents?: Array<{ id?: string; systemPrompt?: string }>;
      plugins?: { load?: { paths?: string[] } };
      mcpServers?: Record<string, unknown>;
      pluginConfig?: Record<string, { contextWindow?: number }>;
      harness?: { confirmDeletes?: boolean; parallelToolCalls?: boolean; shareMcpTools?: boolean };
    };
    let changed = false;
    const paths = raw.plugins?.load?.paths ?? [];
    const pluginPaths = currentPluginPaths(paths, pluginSearchDir);
    if (JSON.stringify(pluginPaths) !== JSON.stringify(paths)) {
      raw.plugins = { ...raw.plugins, load: { ...raw.plugins?.load, paths: pluginPaths } };
      changed = true;
    }
    const avatar = raw.agents?.find((agent) => agent.id === "avatar");
    if (avatar && avatar.systemPrompt !== options.systemPrompt) {
      avatar.systemPrompt = options.systemPrompt;
      changed = true;
    }
    const claude = raw.agents?.find((agent) => agent.id === CLAUDE_AGENT_ID);
    if (!claude) {
      raw.agents = [...(raw.agents ?? []), claudeAgent(options.systemPrompt)];
      changed = true;
    } else if (claude.systemPrompt !== options.systemPrompt) {
      claude.systemPrompt = options.systemPrompt;
      changed = true;
    }
    // Claude Code gets the avatar's browser and desktop tools through the gateway.
    if (raw.harness?.shareMcpTools === undefined) {
      raw.harness = { ...raw.harness, shareMcpTools: true };
      changed = true;
    }
    // Set once: a `false` written by hand stays.
    if (raw.harness?.confirmDeletes === undefined) {
      raw.harness = { ...raw.harness, confirmDeletes: true };
      changed = true;
    }
    if (raw.harness?.parallelToolCalls === undefined) {
      raw.harness = { ...raw.harness, parallelToolCalls: false };
      changed = true;
    }
    const browser = raw.mcpServers?.playwright as { args?: string[] } | undefined;
    if (JSON.stringify(browser?.args) === JSON.stringify(HIDDEN_BROWSER_ARGS)) {
      raw.mcpServers = { ...raw.mcpServers, playwright: browserServer(workspaceRoot) };
      changed = true;
    }
    const unplaced = raw.mcpServers?.playwright as { args?: string[] } | undefined;
    if (JSON.stringify(unplaced?.args) === JSON.stringify(visibleBrowserArgs(workspaceRoot))) {
      raw.mcpServers = { ...raw.mcpServers, playwright: { ...unplaced, args: browserServer(workspaceRoot).args } };
      changed = true;
    }
    // The avatar's own browser keeps its shortcuts current; a browser set up by hand is left alone.
    const own = browserServer(workspaceRoot);
    const current = raw.mcpServers?.playwright as { args?: string[]; shortcuts?: unknown } | undefined;
    if (current && JSON.stringify(current.args) === JSON.stringify(own.args) && JSON.stringify(current.shortcuts) !== JSON.stringify(own.shortcuts)) {
      raw.mcpServers = { ...raw.mcpServers, playwright: { ...current, shortcuts: own.shortcuts } };
      changed = true;
    }
    // Under pluginConfig: `providers` entries keep only text fields.
    if (raw.pluginConfig?.ollama?.contextWindow === undefined) {
      raw.pluginConfig = { ...raw.pluginConfig, ollama: { ...raw.pluginConfig?.ollama, contextWindow: OLLAMA_CONTEXT } };
      changed = true;
    }
    const desktop = desktopControlServer(options);
    if (JSON.stringify(raw.mcpServers?.["desktop-control"]) !== JSON.stringify(desktop)) {
      raw.mcpServers = { ...raw.mcpServers, "desktop-control": desktop };
      changed = true;
    }
    if (changed) await writeFile(configPath, JSON.stringify(raw, null, 2), "utf8");
  } catch {
    // Malformed config: leave it alone rather than clobber a hand edit.
  }
}

async function seedWorkspaceConfig(
  workspaceRoot: string,
  pluginSearchDir: string,
  options: AvatarGatewayOptions,
): Promise<void> {
  const configPath = join(workspaceRoot, "yggdrasil.config.json");
  if (await fileExists(configPath)) {
    await syncAvatarConfig(configPath, workspaceRoot, pluginSearchDir, options);
    return;
  }

  const seed = {
    plugins: {
      load: { paths: [pluginSearchDir] },
      disabled: ["tool-weather"],
    },
    sessions: {
      dir: join(workspaceRoot, "sessions"),
    },
    harness: {
      toolApproval: "never",
      confirmDeletes: true,
      shareMcpTools: true,
      // One approval at a time: each is asked aloud.
      parallelToolCalls: false,
      maxToolIterations: 25,
    },
    agents: [
      {
        id: "avatar",
        label: "Avatar",
        provider: "openai-compat",
        model: "gpt-4o-mini",
        systemPrompt: options.systemPrompt,
      },
      claudeAgent(options.systemPrompt),
    ],
    defaultAgent: "avatar",
    pluginConfig: { ollama: { contextWindow: OLLAMA_CONTEXT } },
    mcpServers: {
      "desktop-control": desktopControlServer(options),
      playwright: browserServer(workspaceRoot),
    },
  };
  await writeFile(configPath, JSON.stringify(seed, null, 2), "utf8");
}

function spawnGatewaySubprocess(workspaceRoot: string, port: number): ChildProcess {
  const cliEntry = require.resolve("@yggdrasil/cli");

  const child = spawn(process.execPath, [cliEntry, "gateway"], {
    cwd: workspaceRoot,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      YGGDRASIL_WORKSPACE: workspaceRoot,
      YGGDRASIL_GATEWAY_PORT: String(port),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  child.stdout?.on("data", (chunk) => console.log(`[gateway:${port}] ${chunk.toString().trimEnd()}`));
  child.stderr?.on("data", (chunk) => console.error(`[gateway:${port}] ${chunk.toString().trimEnd()}`));

  return child;
}

/** Boots a single gateway child process scoped to `workspaceRoot`, on a freshly-allocated port. One per app instance — no multi-window/multi-project concept in this app. */
export async function ensureGateway(
  workspaceRoot: string,
  pluginSearchDir: string,
  options: AvatarGatewayOptions,
): Promise<GatewayHandle> {
  const port = await getFreePort();
  const url = `ws://${HOST}:${port}`;

  await seedWorkspaceConfig(workspaceRoot, pluginSearchDir, options);
  const child = spawnGatewaySubprocess(workspaceRoot, port);

  const deadline = Date.now() + BOOT_TIMEOUT_MS;
  let booted = false;
  while (Date.now() < deadline) {
    if (await probeGateway(port)) {
      booted = true;
      break;
    }
    await sleep(BOOT_POLL_INTERVAL_MS);
  }

  if (!booted) {
    child.kill();
    throw new Error(`Gateway did not become ready within ${BOOT_TIMEOUT_MS}ms`);
  }

  return {
    url,
    port,
    shutdown: () => {
      child.kill();
    },
  };
}
