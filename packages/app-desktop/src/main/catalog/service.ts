// What the catalogue window can ask for. The reviewed plan, with its bytes, stays here: the window only gets text to
// show and an id to send back, so what gets installed is what was reviewed.

import { CatalogError } from "./errors.js";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { applyPlan, listInstalls, ownedBy, removeInstall } from "./install.js";
import { HOOK_FILE, MCP_FILE, planInstall, type InstallPlan } from "./plan.js";
import { probeServer, probeTarget, type ProbeOptions, type ProbeResult } from "./probe.js";
import { probeInSandbox, sandboxTarget, type SandboxOptions, type SandboxResult } from "./sandbox.js";
import { downloadComponent, listCatalog, resolveCommit, type CatalogEntry, type ComponentType } from "./source.js";

export type CatalogFileView = {
  path: string;
  /** null for a file that isn't text. */
  text: string | null;
  /** What the project has now, when installing would change it. */
  previousText: string | null;
  isNew: boolean;
  executable: boolean;
  /** Code that could be run, whether or not the file is marked executable: the review warns about it. */
  script: boolean;
  size: number;
  /** Entries added to a file of the project: `text` holds only those, never the rest of the file. */
  merge: boolean;
};

export type CatalogPreview = {
  planId: string;
  type: ComponentType;
  id: string;
  repo: string;
  commit: string;
  sourceUrl: string;
  files: CatalogFileView[];
  conflicts: string[];
  commands: string[];
  replacesEarlierHooks: boolean;
  envVars: string[];
  toEdit: string[];
  installed: boolean;
  /** Another installed component that owns the same files: this one can't be installed until that is removed. */
  ownedBy: string | null;
  /** For a remote MCP server: where its tools can be asked for before installing, or why they can't. */
  probe: { host: string } | "needsSetup" | null;
  /** For a local MCP server: what a trial in Docker would download, or why there is none. */
  sandbox: { package: string; registry: "npm" | "PyPI"; declaresEnv: boolean } | "needsSetup" | null;
};

export type CatalogInstalled = { type: ComponentType; id: string; commit: string; installedAt: string };

const TYPES: ComponentType[] = ["agent", "skill", "mcp", "hook"];
/** Previews kept waiting for a decision; older ones have to be reviewed again. */
const MAX_PENDING = 5;

const SCRIPT_RE = /\.(sh|bash|zsh|fish|py|js|mjs|cjs|ts|mts|rb|pl|php|ps1|bat|cmd|lua|swift|go|rs)$/i;

const isScript = (path: string, content: Buffer, executable: boolean): boolean =>
  executable || SCRIPT_RE.test(path) || content.subarray(0, 2).toString() === "#!";

/** The user's own keys stay in the entry that gets written, but there is no reason to put them on screen. */
function maskKept(entry: Record<string, unknown>, previous: Record<string, unknown> | undefined): Record<string, unknown> {
  const out = { ...entry };
  for (const field of ["env", "headers"]) {
    const kept = previous?.[field] as Record<string, unknown> | undefined;
    if (kept) out[field] = Object.fromEntries(Object.entries(out[field] as object).map(([k, value]) => [k, Object.hasOwn(kept, k) ? "(your value is kept)" : value]));
  }
  return out;
}

/** What gets added to `.mcp.json` or the settings file, without the rest of what is in there. */
function mergeViews(plan: InstallPlan): CatalogFileView[] {
  const view = (path: string, added: unknown): CatalogFileView => {
    const text = JSON.stringify(added, null, 2);
    return { path, text, previousText: null, isNew: false, executable: false, script: false, size: Buffer.byteLength(text), merge: true };
  };
  const out: CatalogFileView[] = [];
  if (plan.mcpServers.length > 0) {
    out.push(view(MCP_FILE, { mcpServers: Object.fromEntries(plan.mcpServers.map((s) => [s.name, maskKept(s.entry, s.previous)])) }));
  }
  if (plan.hooks.length > 0) {
    const hooks: Record<string, unknown[]> = {};
    for (const { event, entry } of plan.hooks) (hooks[event] ??= []).push(entry);
    out.push(view(HOOK_FILE, { hooks }));
  }
  return out;
}

function asText(content: Buffer): string | null {
  if (content.includes(0)) return null;
  const text = content.toString("utf8");
  return Buffer.from(text, "utf8").equals(content) ? text : null;
}

export function createCatalogService(opts: { dataDir: string; fetchImpl?: typeof fetch; probe?: ProbeOptions; sandbox?: Partial<SandboxOptions> }) {
  const pending = new Map<string, { projectPath: string; plan: InstallPlan }>();
  const source = { fetchImpl: opts.fetchImpl, cacheDir: join(opts.dataDir, "catalog-cache") };
  const recordFile = (projectPath: string): string =>
    join(opts.dataDir, "catalog-installs", `${createHash("sha256").update(projectPath).digest("hex").slice(0, 24)}.json`);

  const assertType = (type: ComponentType): void => {
    if (!TYPES.includes(type)) throw new CatalogError("shape", "Unknown component type");
  };

  return {
    async list(type: ComponentType): Promise<CatalogEntry[]> {
      assertType(type);
      return (await listCatalog(type, source)).sort((a, b) => b.downloads - a.downloads || a.name.localeCompare(b.name));
    },

    async preview(projectPath: string, type: ComponentType, id: string): Promise<CatalogPreview> {
      assertType(type);
      const component = await downloadComponent(type, id, await resolveCommit(source), source);
      const installs = await listInstalls(recordFile(projectPath));
      const earlier = installs.find((r) => r.type === type && r.id === id);
      const plan = await planInstall(projectPath, component, earlier?.hooks);

      const planId = randomUUID();
      pending.set(planId, { projectPath, plan });
      while (pending.size > MAX_PENDING) pending.delete(pending.keys().next().value!);

      const target = type === "mcp" ? probeTarget(component.definition) : null;
      const local = type === "mcp" ? sandboxTarget(component.definition) : null;

      // Every file the component brings, including the ones the project already has unchanged.
      const written = new Map(plan.writes.map((w) => [w.path, w]));
      const files = new Map<string, CatalogFileView>();
      for (const file of component.files) {
        files.set(file.path, { path: file.path, text: asText(file.content), previousText: null, isNew: false, executable: file.executable, script: isScript(file.path, file.content, file.executable), size: file.content.length, merge: false });
      }
      for (const w of written.values()) {
        if (w.path === MCP_FILE || w.path === HOOK_FILE) continue;
        files.set(w.path, {
          path: w.path,
          text: asText(w.content),
          previousText: w.previous ? asText(w.previous) : null,
          isNew: w.before === null,
          executable: w.executable,
          script: isScript(w.path, w.content, w.executable),
          size: w.content.length,
          merge: false,
        });
      }
      for (const added of mergeViews(plan)) files.set(added.path, added);
      return {
        planId,
        type,
        id,
        repo: component.repo,
        commit: component.commit,
        // The exact component, not the catalogue's folder: it is what the user is asked to take responsibility for.
        sourceUrl: `https://github.com/${component.repo}/${type === "skill" ? "tree" : "blob"}/${component.commit}/${component.sourcePath}`,
        files: [...files.values()],
        conflicts: plan.conflicts,
        commands: plan.commands,
        replacesEarlierHooks: plan.replacedHooks.length > 0,
        envVars: plan.envVars,
        toEdit: plan.toEdit,
        installed: !!earlier,
        ownedBy: ownedBy(installs, plan),
        probe: target && target !== "needsSetup" ? { host: target.host } : target,
        sandbox:
          local && local !== "needsSetup"
            ? {
                package: `${local.name}@${local.version}`,
                registry: local.runner === "npx" ? "npm" : "PyPI",
                declaresEnv: Object.values((component.definition?.mcpServers ?? {}) as Record<string, { env?: unknown }>).some((s) => !!s.env),
              }
            : local,
      };
    },

    /** Asks the reviewed server for its tools: over the network when it is remote, inside Docker when it is local. */
    async probe(projectPath: string, planId: string): Promise<ProbeResult | SandboxResult> {
      const waiting = pending.get(planId);
      if (!waiting || waiting.projectPath !== projectPath) throw new CatalogError("expired", "That preview expired; review the component again");
      const { type, definition } = waiting.plan.component;
      const target = type === "mcp" ? probeTarget(definition) : null;
      if (target && target !== "needsSetup") return probeServer(target, opts.probe);
      const local = type === "mcp" ? sandboxTarget(definition) : null;
      if (local && local !== "needsSetup") return probeInSandbox(local, { dataDir: opts.dataDir, ...opts.sandbox });
      throw new CatalogError("shape", "This component has no server that can be asked");
    },

    async install(projectPath: string, planId: string, choice: { accepted: boolean; replaceExisting?: boolean }): Promise<void> {
      const waiting = pending.get(planId);
      if (!waiting || waiting.projectPath !== projectPath) throw new CatalogError("expired", "That preview expired; review the component again");
      await applyPlan(projectPath, waiting.plan, {
        recordFile: recordFile(projectPath),
        accepted: choice.accepted === true,
        replaceExisting: choice.replaceExisting === true,
      });
      pending.delete(planId);
    },

    /** A reviewed agent as a role for Agent Flow: its instructions, without the front matter (tools, model). */
    role(projectPath: string, planId: string, accepted: boolean) {
      const waiting = pending.get(planId);
      if (!waiting || waiting.projectPath !== projectPath) throw new CatalogError("expired", "That preview expired; review the component again");
      if (accepted !== true) throw new CatalogError("notAccepted", "The notice about third-party components has to be accepted first");
      const { component } = waiting.plan;
      if (component.type !== "agent") throw new CatalogError("notAgent", "Only agents can be used as roles");
      const text = component.files[0]!.content.toString("utf8");
      const prompt = text.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n/, "").trim();
      const label = component.id.slice(component.id.lastIndexOf("/") + 1);
      return { label, prompt, source: { id: component.id, repo: component.repo, commit: component.commit } };
    },

    async installed(projectPath: string): Promise<CatalogInstalled[]> {
      return (await listInstalls(recordFile(projectPath))).map(({ type, id, commit, installedAt }) => ({ type, id, commit, installedAt }));
    },

    async remove(projectPath: string, type: ComponentType, id: string): Promise<{ kept: string[] }> {
      assertType(type);
      return removeInstall(projectPath, recordFile(projectPath), type, id);
    },
  };
}
