# Yggdrasil

**A desktop ADE to run coding agents side by side: terminals, worktrees and workflows.**

[![CI](https://github.com/mauriciorossdev/yggdrasilOS/actions/workflows/test.yml/badge.svg)](https://github.com/mauriciorossdev/yggdrasilOS/actions/workflows/test.yml)
[![Latest release](https://img.shields.io/github/v/release/mauriciorossdev/yggdrasilOS)](https://github.com/mauriciorossdev/yggdrasilOS/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

![Three terminals working in parallel inside Yggdrasil](docs/images/agents.gif)

<sub>The demo project and the terminal output in these captures are scripted.</sub>

Yggdrasil is an agentic development environment. It runs the agent CLIs you already use — Claude Code, GitHub Copilot
CLI, Antigravity and omp — next to each other, and gives you one place to see what each one is doing, keep their work
apart and review it before it lands.

> **Status: pre-1.0.** APIs and file formats can still change. Issues and pull requests are welcome — see
> [CONTRIBUTING.md](CONTRIBUTING.md).

## Download

Installers for Windows, macOS (Apple silicon, and Intel from 0.1.43; macOS 13 or newer) and Linux are on the
[releases page](https://github.com/mauriciorossdev/yggdrasilOS/releases/latest). Install the agent CLIs you want to use
separately; Yggdrasil detects them.

The installers are not code signed yet. On Windows, choose **More info → Run anyway**.

Or install from a terminal. macOS and Linux (x86_64):

```sh
curl -LsSf https://yggdrasil-os.dev/install.sh | sh
```

Windows (x64), in PowerShell:

```powershell
irm https://yggdrasil-os.dev/install.ps1 | iex
```

Quit Yggdrasil and run the command again to update. Read the scripts first ([install.sh](https://github.com/mauriciorossdev/yggdrasilOS/blob/main/scripts/install.sh),
[install.ps1](https://github.com/mauriciorossdev/yggdrasilOS/blob/main/scripts/install.ps1)): they download the latest release, check its hash and install it, so you are trusting
this repository's releases. On macOS this is the recommended way: Gatekeeper doesn't check files fetched like this,
and it blocks the `.dmg` on first launch (open **System Settings → Privacy & Security** and click **Open Anyway**).

### Voice assistant

Yggdrasil Avatar is a separate app you talk to. On macOS (Apple silicon or Intel) and Linux (x86_64):

```sh
curl -LsSf https://yggdrasil-os.dev/install-avatar.sh | sh
```

On Windows (PowerShell):

```powershell
irm https://yggdrasil-os.dev/install-avatar.ps1 | iex
```

Or download the installer for your system from the [releases](https://github.com/mauriciorossdev/yggdrasilOS/releases) page (the one named `app-avatar-v…`). It isn't code signed either, and the same notes apply. The Windows and Linux builds are new and have only been checked by CI so far; see the [avatar README](packages/app-avatar/README.md#windows-and-linux) for what to expect.

### Terminal only

If you want the terminal interface or a headless gateway without the desktop app, install the CLI from npm (beta,
needs Node 22 or later):

```sh
npm install -g yggdrasil-os
cd your-project
yggdrasil init   # finds an Anthropic key, a local Ollama or an OpenAI key
yggdrasil tui
```

## What you can do

### Run agents in parallel

Open as many terminal panes as you need and arrange them in a grid or on a canvas. Link two projects and an agent in
one can read or write the other's panes, asking you first. With
Claude Code, the app tells you which pane is waiting for you and which one has finished, and you can queue the next
message while it is still busy.

![Terminal panes side by side](docs/images/terminals.png)

### Keep their work apart with git worktrees

Give each task its own worktree and branch. See what is ready to merge and what is still in progress, then merge,
publish as a pull request or discard. Comments you leave on a diff can be sent back to the agent as a prompt.

![The worktrees view](docs/images/worktrees.png)

### Describe a team, then launch it

Agent Flow is a canvas where you lay out agents, their roles and the CLI each one runs, and load them all into
terminals at once. Connections between external CLIs document the flow; delegation along a connection is enforced only
between Yggdrasil's own agents. Workflows run tasks on a schedule.

![An agent flow with four agents](docs/images/agent-flow.png)

### Organic Driven Development

The Claude Code agents you run in a project get a short guide on how to work, with as much process as the task needs.
Small work they just do. They change code only when your request authorizes it, and close by saying what they did not
verify. Larger work starts with a feature doc in `notes/`: your request quoted, acceptance criteria, tasks and a log.
A task is ticked only with observed proof, helpers are spawned only for a stated reason, parallel workers get their
own worktrees, and you do the merging.

### And the rest of the workbench

- **Documents** — a notes folder that you and your agents both read and write.
- **Repository** — branches, history, diffs and commits.
- **Browser** and **file viewer** — including 3D models and audio.
- **Studio** — describe a plugin or a widget and have an agent build it, with a live preview.
- **Dashboard** — your own widgets, with per-domain network permission.
- **Chat** — with Anthropic, Ollama or any OpenAI-compatible API.
- **Phone** — a Flutter app ([`mobile/app`](mobile/app/README.md)) that talks to your desktop.

## Run from source

Requirements: Node >= 22 and pnpm.

```bash
pnpm install
pnpm build
pnpm desktop     # the desktop app
pnpm test        # unit, integration and end-to-end tests with mock providers
```

`pnpm test:live` runs against Ollama Cloud and needs `OLLAMA_API_KEY`.

## Under the desktop app

The app sits on a platform you can also use without it:

- **Gateway** — a WebSocket RPC bus that connects channels (terminal, HTTP, Discord, Slack, Telegram), agent
  harnesses, tools and LLM providers.
- **Plugin system** — channels, tools, harnesses and providers are plugins loaded from `extensions/`, without modifying
  the core.
- **CLI** — `init`, `run`, `tui`, `gateway` and plugin scaffolding. It is on npm as
  [`yggdrasil-os`](#terminal-only). To run it from the repository after building:

```bash
node packages/cli/dist/index.js tui
node packages/cli/dist/index.js create-plugin my-tool --kind tool
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for how the pieces fit together.

## Bring your own credentials

Nothing in this repository ships with secrets, and no feature needs a backend of ours (the desktop app does report
[anonymous usage](#anonymous-usage-data)):

- **LLM providers** — set `OLLAMA_API_KEY`, `OPENAI_API_KEY` and so on ([provider config](docs/provider-config.md)).
- **GitHub connector** — works out of the box: it ships the public Client ID of Yggdrasil's GitHub OAuth App (Device
  Flow, no client secret; each user authorizes with their own account and the token stays on their machine). To use
  your own OAuth App instead, set `GITHUB_OAUTH_CLIENT_ID` (with "Enable Device Flow" checked).
- **Google connector** — create your own OAuth app and set `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET`. The desktop app
  receives the answer on `http://127.0.0.1:42813/oauth/google/callback`: a "Desktop app" client needs nothing else,
  a "Web application" one must list that address.
- **Phone link** — run your own link server to reach your desktops from any network ([guide](deploy/README.md)).
- **Sync** — self-host `packages/sync-server` and enter its URL in the desktop app's settings.
- **Mobile push** — add your own Firebase config, see [`mobile/app/README.md`](mobile/app/README.md).
- **Desktop updates** — the Windows installer and the Linux AppImage update from this repository's releases when you
  ask; macOS and `.deb` link to the release page. Set `YGGDRASIL_UPDATE_URL` to use a feed you host, or
  `YGGDRASIL_UPDATE_CHECK=0` to turn checks off. On macOS,
  `scripts/update-mac.sh` installs the latest release and asks before restarting the app (see [Download](#download)
  for the first install).

## Anonymous usage data

Packaged desktop builds report once a day to `https://yggdrasil-os.dev/api/ping`, so we know roughly how many people
use the app and from where. It is **on by default**. This is the whole message:

```json
{ "v": 1, "version": "0.1.20", "platform": "darwin", "firstThisMonth": true }
```

No identifier, names, paths or content. The server keeps only daily counters by country, system and version. The
country comes from the IP address, which we do not read or store; the hosting provider (Vercel) keeps it in its own
request logs.

Turn it off in **Settings → General → Privacy** (the same screen shows the exact message), or set
`YGGDRASIL_TELEMETRY=0` or `DO_NOT_TRACK=1`. The first report goes out as soon as the app starts for the first time, and a
notice in the app says so; to send nothing at all, set one of those variables before opening it. If you switched it off, the app asks once after each update
whether you want to share again. Builds you run from source send nothing. Details:
[yggdrasil-os.dev/privacy](https://yggdrasil-os.dev/privacy).

## Docs

See [`docs/`](docs/README.md) and the [roadmap](docs/roadmap.md). Part of the documentation is written in Spanish.

## Contributing and license

See [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).
Released under the [MIT License](LICENSE). Third-party notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
Voice features download third-party models at runtime (Whisper, Piper voices); check their individual licenses before
redistributing builds that bundle them.
