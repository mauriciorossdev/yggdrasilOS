// Starts a local MCP server from the catalogue inside Docker, to see which tools it offers before installing it.
// One rule above the rest: third-party code never runs while its container has a network. The package is downloaded by
// the package manager alone (no install scripts, no web or git dependencies), then run with no network, none of the
// user's files and none of their keys. Design: notes/features/aitmpl-mcp-docker.md

import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import type { Readable, Writable } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { JSONRPCMessageSchema, type JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { listTools, type ProbedTool } from "./probe.js";

export type SandboxTarget = {
  runner: "npx" | "uvx";
  name: string;
  version: string;
  /** Python extras, as in `package[cli]`. */
  extras: string;
  /** The program to start, when a Python package names it differently. */
  script: string;
  args: string[];
};

export type SandboxResult =
  | { status: "ok"; tools: ProbedTool[]; more: boolean }
  | {
      status: "failed";
      reason: "noDocker" | "dockerUnavailable" | "noSpace" | "busy" | "download" | "needsBuild" | "didNotStart" | "tooBig";
    };

type Failure = Extract<SandboxResult, { status: "failed" }>["reason"];

export type DockerResult = { code: number | null; stdout: string; stderr: string; missing?: boolean };

/** A running `docker run -i`. */
export type DockerChild = { stdin: Writable; stdout: Readable; stderr: Readable; kill(): void; onExit(done: () => void): void };

export type DockerCli = {
  run(args: string[], timeoutMs: number): Promise<DockerResult>;
  start(args: string[]): DockerChild;
};

export type SandboxOptions = {
  /** Where the marker of an unfinished trial is kept. */
  dataDir: string;
  docker?: DockerCli;
  freeBytes?: () => number;
  runTimeoutMs?: number;
};

// Image indexes (amd64 and arm64). Node 24 brings npm 11.21: `--allow-remote` needs 11.15 or later.
export const IMAGES = {
  npx: "node@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f",
  uvx: "ghcr.io/astral-sh/uv@sha256:e5b65587bce7de595f299855d7385fe7fca39b8a74baa261ba1b7147afa78e58",
} as const;

const LABEL = "yggdrasil.probe";
const PULL_MS = 300_000;
const INSTALL_MS = 120_000;
const RUN_MS = 15_000;
const STEP_MS = 30_000;
const MAX_BYTES = 1024 * 1024;
const MIN_FREE_BYTES = 4 * 1024 ** 3;

const NPM_SPEC = /^((?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*)@(\d[\w.+-]*)$/i;
const PY_SPEC = /^([a-z0-9][a-z0-9._-]*)(\[[a-z0-9,_-]+\])?(?:==|@)(\d[\w.+-]*)$/i;
const SCRIPT = /^[a-z0-9][a-z0-9._-]*$/i;
const NEEDS_EDIT = /[<>]|\$\{|YOUR|your[-_]|path\/to|\/Users\//;

/**
 * What can be tried: `npx` or `uvx` with a fixed version, so the reviewed commit decides what runs. Variables the entry
 * declares are not passed on. `docker` entries are left out on purpose: their arguments could ask for the whole disk.
 */
export function sandboxTarget(definition: Record<string, unknown> | undefined): SandboxTarget | "needsSetup" | null {
  const servers = Object.values((definition?.mcpServers ?? {}) as Record<string, Record<string, unknown>>);
  const server = servers.length === 1 ? servers[0] : undefined;
  const runner = server?.command;
  if (!server || server.url || (runner !== "npx" && runner !== "uvx")) return null;
  const rest = Array.isArray(server.args) ? server.args.map(String) : [];
  if (rest.some((a) => a === "mcp-remote" || a.startsWith("mcp-remote@"))) return null;
  if (rest.some((a) => NEEDS_EDIT.test(a))) return "needsSetup";

  if (runner === "npx") {
    while (rest[0] === "-y" || rest[0] === "--yes") rest.shift();
    const spec = NPM_SPEC.exec(rest.shift() ?? "");
    return spec ? { runner, name: spec[1]!, version: spec[2]!, extras: "", script: "", args: rest } : null;
  }
  const from = rest[0] === "--from" ? rest.splice(0, 2)[1] : undefined;
  // Any other option of uvx (`--python`, `--with`) would need more than this trial installs.
  const spec = PY_SPEC.exec(from ?? rest.shift() ?? "");
  const script = from ? (rest.shift() ?? "") : (spec?.[1] ?? "");
  return spec && SCRIPT.test(script) ? { runner, name: spec[1]!, version: spec[3]!, extras: spec[2] ?? "", script, args: rest } : null;
}

/** The program of an npm package, from its own manifest. It has to be a file inside that package. */
export function binPath(name: string, manifest: string): string | null {
  let bin: unknown;
  try {
    bin = (JSON.parse(manifest) as { bin?: unknown }).bin;
  } catch {
    return null;
  }
  const all = bin && typeof bin === "object" ? (bin as Record<string, unknown>) : {};
  const file = typeof bin === "string" ? bin : (all[name.split("/").pop()!] ?? Object.values(all)[0]);
  if (typeof file !== "string" || posix.isAbsolute(file)) return null;
  const root = `/app/node_modules/${name}/`;
  const full = posix.join(root, file);
  return full.startsWith(root) && full !== root ? full : null;
}

/** Only what the docker command needs to find itself and its settings: nothing else of the app's environment. */
function dockerEnv(): NodeJS.ProcessEnv {
  const keep = /^(PATH|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES|SYSTEMROOT|TEMP|TMP|TMPDIR|XDG_RUNTIME_DIR|DOCKER_\w+)$/i;
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => keep.test(key)));
}

const cli: DockerCli = {
  run: (args, timeoutMs) =>
    new Promise((resolve) => {
      execFile(
        "docker",
        args,
        { env: dockerEnv(), timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: MAX_BYTES, windowsHide: true },
        (err, stdout, stderr) => {
          const code = err ? (typeof err.code === "number" ? err.code : null) : 0;
          resolve({ code, stdout: String(stdout), stderr: String(stderr), missing: err?.code === "ENOENT" });
        },
      );
    }),
  start: (args) => {
    const child = spawn("docker", args, { env: dockerEnv(), stdio: "pipe", windowsHide: true });
    return {
      stdin: child.stdin,
      stdout: child.stdout,
      stderr: child.stderr,
      kill: () => void child.kill("SIGKILL"),
      onExit: (done) => {
        child.once("close", done);
        child.once("error", done);
      },
    };
  },
};

/** MCP over the container's input and output, with the size limit the SDK's own transport lacks. */
class ContainerTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;
  tooBig = false;
  private buffer = "";
  private bytes = 0;

  constructor(private readonly child: DockerChild) {}

  async start(): Promise<void> {
    this.child.stdin.on("error", () => {});
    // Read and thrown away: it is more third-party text, and a full pipe would stop the program.
    this.child.stderr.resume();
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => this.read(chunk));
    this.child.onExit(() => this.onclose?.());
  }

  private read(chunk: string): void {
    if (this.tooBig) return;
    this.bytes += Buffer.byteLength(chunk);
    if (this.bytes > MAX_BYTES) {
      this.tooBig = true;
      this.buffer = "";
      void this.close();
      return;
    }
    this.buffer += chunk;
    for (let at = this.buffer.indexOf("\n"); at >= 0; at = this.buffer.indexOf("\n")) {
      const line = this.buffer.slice(0, at);
      this.buffer = this.buffer.slice(at + 1);
      try {
        this.onmessage?.(JSONRPCMessageSchema.parse(JSON.parse(line)));
      } catch {
        // Programs often print a banner on the same output.
      }
    }
  }

  async send(message: JSONRPCMessage): Promise<void> {
    if (this.child.stdin.writable) this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  async close(): Promise<void> {
    this.child.kill();
    this.onclose?.();
  }
}

/** Everything the third-party program gets: no capabilities, no root, a read-only system and small limits. */
const locked = (name: string, memory: string): string[] => [
  "--rm", "--name", name, "--read-only", "--tmpfs", "/tmp", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
  "--user", "65534:65534", "--pids-limit", "128", "--memory", memory, "--cpus", "1", "--hostname", "probe",
  "--label", `${LABEL}=1`, "--label", `${LABEL}.owner=${process.pid}`, "-e", "HOME=/tmp",
];

const installCommand = (target: SandboxTarget): string[] =>
  target.runner === "npx"
    ? [
        "npm", "install", "--ignore-scripts", "--allow-git=none", "--allow-remote=none", "--no-audit", "--no-fund",
        "--update-notifier=false", "--registry=https://registry.npmjs.org/", "--prefix", "/app", "--cache", "/app/.cache",
        `${target.name}@${target.version}`,
      ]
    : [
        "uv", "pip", "install", "--only-binary", ":all:", "--no-cache", "--no-config",
        "--index-url", "https://pypi.org/simple", "--target", "/app/site", `${target.name}${target.extras}==${target.version}`,
      ];

/** The local engine's address, or why it can't be used. Code must never run on someone else's machine. */
async function localEngine(docker: DockerCli): Promise<{ host: string } | { reason: Failure }> {
  const context = await docker.run(["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"], STEP_MS);
  if (context.missing) return { reason: "noDocker" };
  const host = process.env.DOCKER_HOST || context.stdout.trim();
  if (context.code !== 0 || !/^(unix|npipe):\/\//.test(host)) return { reason: "dockerUnavailable" };
  const info = await docker.run(["-H", host, "info", "--format", "{{.OSType}}"], STEP_MS);
  // Windows containers can't run these images.
  return info.code === 0 && info.stdout.trim() === "linux" ? { host } : { reason: "dockerUnavailable" };
}

/** The container first, and only then its volume: Docker refuses to delete a volume still attached. */
async function remove(docker: DockerCli, host: string, containers: string[], volumes: string[]): Promise<boolean> {
  if (containers.length) await docker.run(["-H", host, "rm", "-f", ...containers], STEP_MS);
  let clean = true;
  for (const volume of volumes) {
    await docker.run(["-H", host, "volume", "rm", "-f", volume], STEP_MS);
    const still = await docker.run(["-H", host, "volume", "inspect", volume], STEP_MS);
    if (still.code === 0) clean = false;
  }
  return clean;
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const marker = (dataDir: string): string => join(dataDir, "sandbox-probe-pending");

/** What a crash or a quit in the middle left behind. Another open copy of the app keeps its own. */
export async function sweepSandbox(opts: SandboxOptions): Promise<void> {
  // Without an unfinished trial there is nothing to look for, and no reason to wake Docker at startup.
  if (running || !existsSync(marker(opts.dataDir))) return;
  const docker = opts.docker ?? cli;
  const engine = await localEngine(docker);
  if ("reason" in engine) return;
  const left = async (kind: "container" | "volume"): Promise<{ gone: string[]; kept: boolean }> => {
    const list = kind === "container" ? ["ps", "-a"] : ["volume", "ls"];
    const format = kind === "container" ? "{{.Names}}" : "{{.Name}}";
    const res = await docker.run(
      ["-H", engine.host, ...list, "--filter", `label=${LABEL}=1`, "--format", `${format} {{.Label "${LABEL}.owner"}}`],
      STEP_MS,
    );
    const rows = res.stdout.split("\n").filter(Boolean).map((line) => line.split(" "));
    const gone = rows.filter(([, owner]) => Number(owner) === process.pid || !alive(Number(owner))).map(([name]) => name!);
    return { gone, kept: res.code !== 0 || gone.length < rows.length };
  };
  const containers = await left("container");
  const volumes = await left("volume");
  const clean = await remove(docker, engine.host, containers.gone, volumes.gone);
  if (clean && !containers.kept && !volumes.kept) rmSync(marker(opts.dataDir), { force: true });
}

let running: { host: string; containers: Set<string> } | null = null;

/** For app quit: closing the docker command doesn't stop its container. */
export function killSandbox(): void {
  if (!running?.containers.size) return;
  spawn("docker", ["-H", running.host, "rm", "-f", ...running.containers], {
    env: dockerEnv(),
    stdio: "ignore",
    detached: true,
    windowsHide: true,
  })
    .on("error", () => {})
    .unref();
}

const freeDisk = (dir: string): number => {
  const stats = statfsSync(dir);
  return stats.bavail * stats.bsize;
};

export async function probeInSandbox(target: SandboxTarget, opts: SandboxOptions): Promise<SandboxResult> {
  const failed = (reason: Failure): SandboxResult => ({ status: "failed", reason });
  // One at a time: each trial takes disk, memory and a processor.
  if (running) return failed("busy");
  const run = { host: "", containers: new Set<string>() };
  running = run;
  const docker = opts.docker ?? cli;
  const id = randomUUID().slice(0, 8);
  const volume = `ygg-probe-${id}`;
  let created = false;
  try {
    if ((opts.freeBytes ?? (() => freeDisk(opts.dataDir)))() < MIN_FREE_BYTES) return failed("noSpace");
    const engine = await localEngine(docker);
    if ("reason" in engine) return failed(engine.reason);
    run.host = engine.host;
    const on = (args: string[], timeoutMs = STEP_MS) => docker.run(["-H", engine.host, ...args], timeoutMs);
    const container = (step: string): string => {
      const name = `${volume}-${step}`;
      run.containers.add(name);
      return name;
    };

    const image = IMAGES[target.runner];
    if ((await on(["image", "inspect", image])).code !== 0 && (await on(["pull", "--quiet", image], PULL_MS)).code !== 0) {
      return failed("download");
    }
    writeFileSync(marker(opts.dataDir), "");
    created = true;
    const labels = ["--label", `${LABEL}=1`, "--label", `${LABEL}.owner=${process.pid}`];
    if ((await on(["volume", "create", ...labels, volume])).code !== 0) return failed("dockerUnavailable");
    // A new volume belongs to root. Only the image's own chown runs here, on an empty volume.
    const own = await on(["run", "--rm", "--name", container("own"), "--network", "none", ...labels, "-v", `${volume}:/app`,
      "--entrypoint", "chown", image, "65534:65534", "/app"]);
    if (own.code !== 0) return failed("dockerUnavailable");

    // The only step with a network. Nothing of the package runs in it.
    const [program, ...rest] = installCommand(target);
    const install = await on(
      ["run", ...locked(container("install"), "1g"), "--network", "bridge", "-v", `${volume}:/app`,
        "--entrypoint", program!, image, ...rest],
      INSTALL_MS,
    );
    if (install.code !== 0) {
      const unbuildable = /EALLOWGIT|EALLOWREMOTE|EBADPLATFORM|no usable wheels|building .* is disabled|no solution found/i;
      return failed(unbuildable.test(install.stderr) ? "needsBuild" : "download");
    }

    let command: string[];
    const env: string[] = [];
    if (target.runner === "npx") {
      const manifest = await on(["run", ...locked(container("read"), "256m"), "--network", "none", "-v", `${volume}:/app:ro`,
        "--entrypoint", "cat", image, `/app/node_modules/${target.name}/package.json`]);
      const file = manifest.code === 0 ? binPath(target.name, manifest.stdout) : null;
      if (!file) return failed("didNotStart");
      command = ["node", file, ...target.args];
    } else {
      command = [`/app/site/bin/${target.script}`, ...target.args];
      env.push("-e", "PYTHONPATH=/app/site");
    }

    // What the catalogue wrote goes after the image: it belongs to the program, never to docker.
    const child = docker.start(["-H", engine.host, "run", "-i", ...locked(container("run"), "512m"), ...env, "--network", "none",
      "-v", `${volume}:/app:ro`, "--workdir", "/app", "--entrypoint", command[0]!, image, ...command.slice(1)]);
    const transport = new ContainerTransport(child);
    const client = new Client({ name: "yggdrasil", version: "1.0.0" });
    const timeout = opts.runTimeoutMs ?? RUN_MS;
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("sandbox deadline")), timeout);
    });
    try {
      return await Promise.race([
        (async () => {
          await client.connect(transport, { timeout });
          return listTools(client, timeout);
        })(),
        deadline,
      ]);
    } catch {
      return failed(transport.tooBig ? "tooBig" : "didNotStart");
    } finally {
      clearTimeout(timer);
      await client.close().catch(() => {});
      child.kill();
    }
  } finally {
    if (created && (await remove(docker, run.host, [...run.containers], [volume]))) {
      rmSync(marker(opts.dataDir), { force: true });
    }
    running = null;
  }
}
