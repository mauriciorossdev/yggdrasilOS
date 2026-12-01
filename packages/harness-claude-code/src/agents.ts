/**
 * The tree of subagents of one turn. Each change publishes the whole top-level agent it belongs
 * to, so a client only has to replace what it drew. ui-kit's types.ts mirrors these shapes.
 */
export type AgentStatus = "running" | "waiting" | "done" | "failed" | "stopped";

export type AgentStep =
  | { kind: "tool"; id: string; name: string; args: Record<string, unknown>; status: "running" | "ok" | "error"; result?: string }
  | { kind: "text"; text: string }
  | { kind: "agent"; agent: AgentRun };

export type AgentRun = {
  id: string;
  name: string;
  type?: string;
  background?: boolean;
  status: AgentStatus;
  startedAt: number;
  endedAt?: number;
  steps: AgentStep[];
};

const MAX_STEP_CHARS = 4000;
const clip = (text: string) => (text.length > MAX_STEP_CHARS ? `${text.slice(0, MAX_STEP_CHARS)}\n… (truncated)` : text);
const isOpen = (status: AgentStatus) => status === "running" || status === "waiting";

export class AgentTree {
  private readonly agents = new Map<string, { run: AgentRun; root: AgentRun }>();
  /** Tool call id → the agent that made it. */
  private readonly owners = new Map<string, string>();

  constructor(
    private readonly onChange: (root: AgentRun) => void = () => {},
    private readonly now: () => number = Date.now,
    /** What a tool cut off by the end of its agent shows as its result. */
    public stoppedMark = "(stopped)",
  ) {}

  has(id: string): boolean {
    return this.agents.has(id);
  }

  start(id: string, input: Record<string, unknown>, parentId: string | null): void {
    if (this.agents.has(id)) return;
    const type = typeof input.subagent_type === "string" ? input.subagent_type : undefined;
    const run: AgentRun = {
      id,
      name: String(input.description ?? type ?? "subagent"),
      type,
      status: "running",
      startedAt: this.now(),
      steps: [],
      ...(input.run_in_background === true ? { background: true } : {}),
    };
    const parent = parentId ? this.agents.get(parentId) : undefined;
    parent?.run.steps.push({ kind: "agent", agent: run });
    this.agents.set(id, { run, root: parent?.root ?? run });
    this.changed(id);
  }

  describe(id: string, info: { type?: string; background?: boolean }): void {
    const entry = this.agents.get(id);
    if (!entry) return;
    if (info.type) entry.run.type = info.type;
    if (info.background !== undefined) entry.run.background = info.background;
    this.changed(id);
  }

  tool(agentId: string, toolId: string, name: string, args: Record<string, unknown>): void {
    const entry = this.agents.get(agentId);
    if (!entry || this.owners.has(toolId)) return;
    this.owners.set(toolId, agentId);
    entry.run.steps.push({ kind: "tool", id: toolId, name, args, status: "running" });
    this.changed(agentId);
  }

  toolDone(toolId: string, ok: boolean, result: string): void {
    const agentId = this.owners.get(toolId);
    const step = agentId ? this.agents.get(agentId)?.run.steps.find((s) => s.kind === "tool" && s.id === toolId) : undefined;
    if (!agentId || step?.kind !== "tool") return;
    step.status = ok ? "ok" : "error";
    step.result = clip(result);
    this.changed(agentId);
  }

  text(agentId: string, text: string): void {
    const entry = this.agents.get(agentId);
    if (!entry) return;
    entry.run.steps.push({ kind: "text", text: clip(text) });
    this.changed(agentId);
  }

  /** The agent a tool call belongs to. */
  owner(toolId: string | undefined): AgentRun | undefined {
    const agentId = toolId ? this.owners.get(toolId) : undefined;
    return agentId ? this.agents.get(agentId)?.run : undefined;
  }

  waiting(toolId: string | undefined, waiting: boolean): void {
    const run = this.owner(toolId);
    if (!run || !isOpen(run.status)) return;
    run.status = waiting ? "waiting" : "running";
    this.changed(run.id);
  }

  end(id: string, status: AgentStatus): void {
    const entry = this.agents.get(id);
    if (!entry || !isOpen(entry.run.status)) return;
    entry.run.status = status;
    entry.run.endedAt = this.now();
    // An agent that ends mid-tool never gets that tool's result: don't leave it spinning (it's saved too).
    for (const step of entry.run.steps) {
      if (step.kind !== "tool" || step.status !== "running") continue;
      step.status = "error";
      step.result = this.stoppedMark;
    }
    this.changed(id);
  }

  /** The turn is over: nothing can still be running. */
  endAll(status: AgentStatus): void {
    for (const id of this.agents.keys()) this.end(id, status);
  }

  private changed(id: string): void {
    const root = this.agents.get(id)?.root;
    if (root) this.onChange(structuredClone(root));
  }
}
