import { randomUUID } from "node:crypto";
import { defineTool } from "@yggdrasil/tools-sdk";
import { getKernelContext } from "@yggdrasil/kernel";
import { findNode, flowHandles, nodeRole, readFlow, updateFlow, type FlowEdge, type FlowNode } from "./flow.js";

const CLAUDE_CODE = "claude-code";

function workspace(root: string | undefined): string {
  const folder = root ?? getKernelContext()?.workspaceRoot;
  if (!folder) throw new Error("Agent Flow needs a project folder");
  return folder;
}

export const listFlowAgentsTool = defineTool({
  name: "agentflow_list",
  description:
    "Lists the agents of this project's Agent Flow (the user's team canvas): the handle to pass to invoke_agent, " +
    "what engine each runs on and its role. Call it before creating an agent, so an existing role is reused.",
  parameters: { type: "object", properties: {} },
  riskLevel: "safe",
  async execute(ctx) {
    const flow = await readFlow(workspace(ctx.workspaceRoot));
    const handles = flowHandles(flow.nodes);
    const config = getKernelContext()?.config;
    return {
      agents: flow.nodes.map((n) => ({ handle: handles.get(n.id), name: n.name, engine: n.harness.type, role: nodeRole(n).slice(0, 300) })),
      projectAgents: (config?.agents ?? []).map((a) => a.id),
    };
  },
});

export const addFlowAgentTool = defineTool({
  name: "agentflow_add_agent",
  description:
    "Adds an agent (for example QA, Architect, Reviewer) to this project's Agent Flow and saves it, so the user sees " +
    "it on the canvas and can reuse it. It only defines the agent: hand it work with invoke_agent and the returned handle. " +
    "If an agent with that name already exists it is returned unchanged.",
  parameters: {
    type: "object",
    properties: {
      name: { type: "string", description: 'Short role name, e.g. "QA" or "Architect".' },
      role: { type: "string", description: "Instructions that define this agent: what it does and how it reports back." },
      engine: { type: "string", enum: ["claude", "yggdrasil"], description: "Only when the user asks for one: the engine it runs on. Default: the same as yours." },
      model: { type: "string", description: "Only when the user asks for one: the model it runs on." },
      reportsTo: { type: "string", description: "Handle of the agent in the flow that leads this one. Omit when you lead it." },
    },
    required: ["name", "role"],
  },
  riskLevel: "moderate",
  async execute(ctx, args) {
    const name = String(args.name ?? "").trim().slice(0, 60);
    const role = String(args.role ?? "").trim();
    const reportsTo = String(args.reportsTo ?? "").trim();
    if (!name) throw new Error("agentflow_add_agent: name is required");
    if (!role) throw new Error("agentflow_add_agent: role is required");

    // Unless asked otherwise, the new agent runs on the same engine as the one asking for it.
    const caller = (ctx.metadata?.agentId as string | undefined) ?? "default";
    const own = caller === CLAUDE_CODE ? "claude" : "yggdrasil";
    const engine = args.engine === "claude" || args.engine === "yggdrasil" ? args.engine : own;
    const model = String(args.model ?? "").trim();
    const harness: FlowNode["harness"] = {
      ...(engine === "claude" ? { type: engine, systemPromptAppend: role } : { type: engine, agentId: own === engine ? caller : "default", initialPrompt: role }),
      ...(model ? { model } : {}),
    };

    const added = await updateFlow(workspace(ctx.workspaceRoot), (flow) => {
      const existing = findNode(flow.nodes, name);
      if (existing) return { result: { created: false, node: existing, edge: undefined, handle: flowHandles(flow.nodes).get(existing.id)! } };
      const leader = reportsTo ? findNode(flow.nodes, reportsTo) : undefined;
      if (reportsTo && !leader) throw new Error(`agentflow_add_agent: no agent "${reportsTo}" in the flow`);
      const lowest = flow.nodes.reduce((y, n) => Math.max(y, n.position.y), 0);
      const node: FlowNode = {
        id: randomUUID(),
        name,
        position: { x: (flow.nodes.length % 4) * 280, y: flow.nodes.length ? lowest + 160 : 0 },
        harness,
      };
      const edge: FlowEdge | undefined = leader ? { id: randomUUID(), from: leader.id, to: node.id } : undefined;
      const next = { ...flow, nodes: [...flow.nodes, node], edges: edge ? [...flow.edges, edge] : flow.edges };
      return { flow: next, result: { created: true, node, edge, handle: flowHandles(next.nodes).get(node.id)! } };
    });

    if (added.created) void ctx.events?.emit("agentflow.changed", { sessionKey: ctx.sessionKey, node: added.node, edge: added.edge });
    return { created: added.created, handle: added.handle, name: added.node.name, engine: added.node.harness.type };
  },
});
