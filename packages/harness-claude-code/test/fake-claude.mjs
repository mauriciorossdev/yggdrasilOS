// Stands in for `claude -p --output-format stream-json`, replaying the event shapes seen from
// Claude Code 2.1.333. The prompt picks the scenario.
import { readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createInterface } from "node:readline";

const args = process.argv.slice(2);
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const session = value("--resume") ?? "claude-session-1";
const emit = (e) => process.stdout.write(`${JSON.stringify({ session_id: session, parent_tool_use_id: null, ...e })}\n`);
if (process.env.FAKE_CLAUDE_RECORD) writeFileSync(process.env.FAKE_CLAUDE_RECORD, JSON.stringify({ args, env: Object.keys(process.env) }));

const say = (text) => {
  emit({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
  emit({ type: "assistant", message: { content: [{ type: "text", text }], usage: { input_tokens: 1000, cache_read_input_tokens: 99000, output_tokens: 0 } } });
};
const finish = (extra = {}) =>
  emit({ type: "result", subtype: "success", is_error: false, usage: { input_tokens: 10, output_tokens: 5 }, modelUsage: { "claude-test": { contextWindow: 1_000_000 } }, ...extra });

function approve(tool, input, id) {
  const server = JSON.parse(readFileSync(value("--mcp-config"), "utf8")).mcpServers.yggdrasil_approver;
  return new Promise((resolve) => {
    const req = request({ host: "127.0.0.1", port: server.env.YGG_APPROVER_PORT, method: "POST", headers: { authorization: server.env.YGG_APPROVER_TOKEN } }, (res) => {
      let data = "";
      res.on("data", (d) => (data += d));
      res.on("end", () => resolve(JSON.parse(data)));
    });
    req.end(JSON.stringify({ tool_name: tool, input, tool_use_id: id }));
  });
}

let nextLine;

async function run(prompt) {
  emit({ type: "system", subtype: "init", apiKeySource: "none", model: "claude-test" });
  emit({ type: "rate_limit_event", rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.11, resetsAt: 100 }, seven_day: { utilization: 0.4, resetsAt: 200 } } } });
  if (prompt === "hang") return say("working");
  if (prompt === "expired") {
    say("Login expired · Run /login");
    return finish({ is_error: true, result: "Login expired · Run /login" });
  }
  if (prompt === "remove") {
    const reply = await approve("Bash", { command: "rm notes.txt" }, "t9");
    return finish();
  }
  if (prompt === "tool") {
    say("Running it.");
    emit({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "echo hi" } }] } });
    const reply = await approve("Bash", { command: "echo hi" }, "t1");
    const ok = reply.behavior === "allow";
    emit({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: ok ? "hi" : reply.message, is_error: !ok }] } });
    say("Done.");
    return finish();
  }
  if (prompt === "stuck-agent") {
    // Like the real CLI, which reports the agent as failed on its way out when interrupted.
    process.prependListener("SIGINT", () => emit({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "s1", content: "interrupted", is_error: true }] } }));
    emit({ type: "assistant", message: { content: [{ type: "tool_use", id: "s1", name: "Agent", input: { description: "Slow" } }] } });
    return emit({ type: "assistant", parent_tool_use_id: "s1", message: { content: [{ type: "tool_use", id: "s2", name: "Bash", input: { command: "sleep 60" } }] } });
  }
  if (prompt === "agent") {
    emit({ type: "assistant", message: { content: [{ type: "tool_use", id: "a1", name: "Agent", input: { description: "Run tests" } }] } });
    emit({ type: "system", subtype: "task_started", task_id: "k1", tool_use_id: "a1", subagent_type: "general-purpose", is_backgrounded: false });
    emit({ type: "assistant", parent_tool_use_id: "a1", message: { content: [{ type: "text", text: "inner thoughts" }, { type: "tool_use", id: "t2", name: "Bash", input: { command: "npm test" } }] } });
    await approve("Bash", { command: "npm test" }, "t2");
    emit({ type: "user", parent_tool_use_id: "a1", message: { content: [{ type: "tool_result", tool_use_id: "t2", content: "ok" }] } });
    // A nested agent inside the first one.
    emit({ type: "assistant", parent_tool_use_id: "a1", message: { content: [{ type: "tool_use", id: "a9", name: "Agent", input: { description: "Deeper" } }] } });
    emit({ type: "assistant", parent_tool_use_id: "a9", message: { content: [{ type: "tool_use", id: "t3", name: "Read", input: { file_path: "x" } }] } });
    emit({ type: "user", parent_tool_use_id: "a9", message: { content: [{ type: "tool_result", tool_use_id: "t3", content: "x" }] } });
    emit({ type: "user", parent_tool_use_id: "a1", message: { content: [{ type: "tool_result", tool_use_id: "a9", content: "read" }] } });
    emit({ type: "system", subtype: "task_notification", task_id: "k1", tool_use_id: "a1", status: "completed" });
    emit({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "a1", content: [{ type: "text", text: "tests pass" }] }] } });
    say("All good.");
    return finish();
  }
  if (prompt === "background") {
    emit({ type: "assistant", message: { content: [{ type: "tool_use", id: "a2", name: "Agent", input: { description: "Wait", prompt: "sleep" } }] } });
    emit({ type: "system", subtype: "task_started", task_id: "bg", tool_use_id: "a2", is_backgrounded: true });
    emit({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "a2", content: "Async agent launched successfully. (internal metadata)" }] } });
    say("launched");
    finish();
    setTimeout(() => {
      emit({ type: "system", subtype: "task_notification", task_id: "bg", tool_use_id: "a2", status: "completed" });
      say("the agent finished");
      finish();
    }, 60);
    return;
  }
  // One background agent, and when it ends a second one, during which the user says something.
  if (prompt === "chain") {
    const launch = (id) => {
      emit({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Agent", input: { description: id } }] } });
      emit({ type: "system", subtype: "task_started", task_id: id, tool_use_id: id, is_backgrounded: true });
    };
    const end = (id) => emit({ type: "system", subtype: "task_notification", task_id: id, tool_use_id: id, status: "completed" });
    const turn = () => emit({ type: "system", subtype: "init", apiKeySource: "none", model: "claude-test" });
    launch("first");
    say("one launched");
    finish();
    await new Promise((r) => setTimeout(r, 30));
    end("first");
    await new Promise((r) => setTimeout(r, 30));
    turn();
    launch("second");
    say("two launched");
    finish();
    const more = await new Promise((resolve) => (nextLine = resolve));
    turn();
    emit({ type: "user", message: { role: "user", content: more }, isReplay: true });
    say(`Got: ${more}`);
    finish();
    end("second");
    await new Promise((r) => setTimeout(r, 30));
    turn();
    say("both done");
    return finish();
  }
  if (prompt === "steer") {
    say("Working.");
    const more = await new Promise((resolve) => (nextLine = resolve));
    // With --replay-user-messages the CLI echoes a message when the model takes it.
    emit({ type: "user", message: { role: "user", content: more }, isReplay: true });
    say(`Got: ${more}`);
    return finish();
  }
  say(`echo: ${prompt}`);
  finish();
}

let open = true;
createInterface({ input: process.stdin })
  .on("line", (line) => {
    const text = JSON.parse(line).message.content;
    if (!nextLine) return void run(text);
    nextLine(text);
    nextLine = undefined;
  })
  .on("close", () => {
    open = false;
    process.exit(0);
  });
// "hang" waits for a signal.
process.on("SIGINT", () => process.exit(open ? 0 : 0));
