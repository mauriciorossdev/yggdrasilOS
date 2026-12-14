/** The project's Agent Flow (`agent-flow.json`) as the agents see it. The canvas in app-desktop owns the format. */
import { randomUUID } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

export type FlowNode = {
  id: string;
  name: string;
  position: { x: number; y: number };
  harness: { type: string; agentId?: string; model?: string; initialPrompt?: string; systemPromptAppend?: string; task?: string };
};
export type FlowEdge = { id: string; from: string; to: string; label?: string };
export type Flow = { version: 1; name: string; nodes: FlowNode[]; edges: FlowEdge[]; supervisor: { type: string; agentId?: string }; updatedAt: number; teamId?: string };

const file = (root: string) => join(root, "agent-flow.json");

export async function readFlow(root: string): Promise<Flow> {
  let raw: string;
  try {
    raw = await readFile(file(root), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return { version: 1, name: "Flow", nodes: [], edges: [], supervisor: { type: "human" }, updatedAt: Date.now() };
  }
  // A file that doesn't parse throws: writing over it would lose the user's flow.
  const flow = JSON.parse(raw) as Flow;
  return { ...flow, nodes: flow.nodes ?? [], edges: flow.edges ?? [] };
}

// One change at a time: two agents added in the same reply must both stay.
let writing: Promise<unknown> = Promise.resolve();

export function updateFlow<T>(root: string, change: (flow: Flow) => { flow?: Flow; result: T }): Promise<T> {
  const next = writing.then(async () => {
    const { flow, result } = change(await readFlow(root));
    if (flow) {
      const temp = `${file(root)}.${randomUUID()}.tmp`;
      await writeFile(temp, JSON.stringify({ ...flow, updatedAt: Date.now() }, null, 2), "utf8");
      await rename(temp, file(root));
    }
    return result;
  });
  writing = next.catch(() => {});
  return next;
}

const slug = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "node";

/**
 * What each node is called when handing it work. Yggdrasil nodes go first so theirs match the
 * canvas's `nodeHandles`, which names their terminal panes.
 */
export function flowHandles(nodes: FlowNode[]): Map<string, string> {
  const handles = new Map<string, string>();
  const taken = new Set<string>();
  const ordered = [...nodes.filter((n) => n.harness.type === "yggdrasil"), ...nodes.filter((n) => n.harness.type !== "yggdrasil")];
  for (const node of ordered) {
    const base = slug(node.name);
    let handle = base;
    for (let n = 2; taken.has(handle); n++) handle = `${base}-${n}`;
    taken.add(handle);
    handles.set(node.id, handle);
  }
  return handles;
}

export function findNode(nodes: FlowNode[], wanted: string): FlowNode | undefined {
  const handles = flowHandles(nodes);
  return nodes.find((n) => handles.get(n.id) === wanted) ?? nodes.find((n) => slug(n.name) === slug(wanted));
}

export function nodeRole(node: FlowNode): string {
  const { harness } = node;
  return [harness.systemPromptAppend ?? harness.initialPrompt, harness.task].filter((s) => s?.trim()).join("\n\n");
}
