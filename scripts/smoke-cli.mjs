#!/usr/bin/env node
// Installs the packaged CLI the way a user would, in empty folders, and checks that it is a working install: its own
// plugins load, the web console is served and another computer is turned away without a key.
//
//   node scripts/smoke-cli.mjs dist-cli/yggdrasil-os-<version>.tgz
import { execSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const tarball = resolve(process.argv[2] ?? "");
const dir = mkdtempSync(join(tmpdir(), "ygg-smoke-"));
const [prefix, project, home] = ["prefix", "project", "home"].map((name) => join(dir, name));
for (const path of [prefix, project, home]) mkdirSync(path);

const windows = process.platform === "win32";
const bin = windows ? join(prefix, "yggdrasil.cmd") : join(prefix, "bin", "yggdrasil");
const PORT = 18987;
// No keys and a home of its own: nothing of whoever runs this reaches the install.
const env = {
  PATH: process.env.PATH,
  HOME: home,
  USERPROFILE: home,
  SystemRoot: process.env.SystemRoot,
  YGGDRASIL_GATEWAY_HOST: "0.0.0.0",
  YGGDRASIL_GATEWAY_PORT: String(PORT),
};
const run = (command) => execSync(`"${bin}" ${command}`, { cwd: project, env, encoding: "utf8", shell: true });

const check = (ok, what) => {
  if (!ok) throw new Error(`failed: ${what}`);
  console.log(`ok  ${what}`);
};

/** One request over the gateway's socket, from the given address. */
const ask = (host, method, params = {}) =>
  new Promise((done, fail) => {
    const socket = new WebSocket(`ws://${host}:${PORT}`);
    const timer = setTimeout(() => fail(new Error(`${method} from ${host}: no answer`)), 10_000);
    socket.onerror = () => fail(new Error(`${method} from ${host}: could not connect`));
    socket.onopen = () => socket.send(JSON.stringify({ id: "1", method, params }));
    socket.onmessage = (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id !== "1") return;
      clearTimeout(timer);
      socket.close();
      done(message);
    };
  });

let gateway;
try {
  execSync(`npm install -g --prefix "${prefix}" --no-audit --no-fund "${tarball}"`, { stdio: "pipe", shell: true });
  check(run("--help").includes("yggdrasil tui"), "the command is installed");
  check(run("init").includes("Next: yggdrasil tui"), "init writes a config");
  // A developer's machine may have Ollama running; the checks below are for one with nothing.
  const configPath = join(project, "yggdrasil.config.json");
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  delete config.providers;
  writeFileSync(configPath, JSON.stringify(config));

  gateway = spawn(`"${bin}" gateway`, { cwd: project, env, shell: true, stdio: "pipe", detached: !windows });
  let log = "";
  for (const stream of [gateway.stdout, gateway.stderr]) stream.on("data", (data) => (log += data));
  let up = false;
  for (let i = 0; i < 60 && !up; i++) {
    await new Promise((r) => setTimeout(r, 500));
    up = await fetch(`http://127.0.0.1:${PORT}/`).then((r) => r.ok, () => false);
  }
  if (!up) console.log(log);
  check(up, "the gateway starts");
  check((await fetch(`http://127.0.0.1:${PORT}/ui/`)).ok, "the web console is served");

  const plugins = JSON.stringify((await ask("127.0.0.1", "plugins.list")).result);
  for (const id of ["harness-llm", "provider-anthropic", "provider-ollama", "provider-openai-compat", "tool-fs", "tool-shell"]) {
    check(plugins.includes(`"${id}"`), `plugin ${id} loaded`);
  }
  check(!/destructive-demo|telegram|slack|discord/.test(plugins), "no demo or unconfigured channel");
  const tools = JSON.stringify((await ask("127.0.0.1", "tools.list")).result);
  check(tools.includes("fs_read_file") && tools.includes("shell_exec"), "file and shell tools are there");

  // Without any key the answer must be an error that says so, never the built-in echo.
  const reply = JSON.stringify(await ask("127.0.0.1", "chat.send", { message: "hola" }));
  console.log(`    ${reply.slice(0, 160)}`);
  check(!/echo:/i.test(reply) && /api.?key/i.test(reply), "without a key it says what is missing");

  const lan = Object.values(networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && !i.internal)?.address;
  if (lan) check((await ask(lan, "tools.list")).error?.code === "UNAUTHORIZED", "another address without a key is refused");
  else console.log("--  no network address here: remote refusal not checked");
} finally {
  if (gateway?.pid) {
    if (windows) execSync(`taskkill /pid ${gateway.pid} /t /f`, { stdio: "ignore" });
    else process.kill(-gateway.pid, "SIGKILL");
  }
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  } catch {
    // Windows can hold a file a moment longer; the folder is in the temp dir.
  }
}
process.exit(0);
