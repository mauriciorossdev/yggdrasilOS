# @yggdrasil/app-avatar

Voice avatar client for the Yggdrasil gateway — only packaged for Windows for now. Hands-free or
push-to-talk mic → local transcription → a fully configurable, tool-using LLM agent → streamed text reply → local
Piper TTS read-aloud. Separate app from `@yggdrasil/app-desktop` — a single-window voice assistant, not
a dev-workspace tool.

The STT → LLM → TTS pipeline is in place; 3D avatar rendering + lipsync (React Three Fiber + Ready
Player Me) is still deferred.

## Architecture

Same pattern as `app-desktop`: on launch, the Electron main process spawns its own `@yggdrasil/cli
gateway` subprocess (`src/main/gateway.ts`) scoped to the app's own `userData` directory, and the
renderer talks to it over WebSocket via `@yggdrasil/client-web`. That gateway subprocess owns all LLM
provider config (`yggdrasil.config.json`'s `providers.<id>.{baseUrl,apiKey,defaultModel}`), so provider
host/model/API key are configured exactly like they are in `app-desktop` (Settings → Providers / Agent)
— including pointing a provider at a different machine on the LAN (e.g. Ollama on a GPU box).

**Approvals.** `tool-system` (filesystem/shell/`open_path`) and `tool-mcp` are enabled. The gateway's
`chat.send` uses the session's approval mode, which starts as `auto`: anything that isn't safe asks, in
`ApprovalBar`. The seeded `harness.toolApproval: "never"` only applies to turns that have nobody to ask.
`harness.confirmDeletes: true` makes deleting or overwriting a file ask in every mode, `yolo` included
(built-in tool loop only). Recognizing it in a shell command is best effort: `mv`, `cp` or `Move-Item`
onto an existing file, and anything a script does, don't show. `harness.maxToolIterations` is raised to 25 so a run→read-output→adjust→retry loop
has room to finish. The avatar agent's system prompt (`AVATAR_SYSTEM_PROMPT`) tells it to use tools for
real, iterate until it has a concrete result, and decide for itself whether a task warrants stating a
plan first.

**Web access** is the Playwright MCP server (`npx @playwright/mcp`, needs Node and Chrome): one visible
window the agent controls and the user can use too, with its own profile in `<userData>-browser`.
Websites are opened there; `open_on_screen` is for apps and folders. When a task uses it, the app's window
moves to the left of the screen and the browser opens beside it (Settings → Browser turns that off; some
Linux desktops place windows themselves). **Arrange** in the header, or saying "ordena las ventanas" / "arrange the windows", puts both back,
opening the browser if it was closed. `toolRisk` in the server's config
lets navigating and reading pages run without asking, while clicking and typing ask. `shortcuts` adds
`media_control` (pause, resume, mute, volume): fixed code in the page that runs without asking, while
running any other code there still asks. The avatar also
sets `pluginConfig.ollama.contextWindow` to 32768: with Ollama's own, smaller context, a long page pushes
the instructions out.

Since a model deciding "the tool call itself was the answer" and returning empty text happens often
enough with smaller local models (despite the system prompt asking for a spoken acknowledgment) — and
in a voice app, empty text means silence with zero feedback — `fallbackReplyText`
(`src/renderer/src/chat/fallbackReply.ts`) is an application-level safety net: if the final text is
empty, it synthesizes something ("Listo — open_path.") from whichever tools ran that turn, used for
both the displayed message and what TTS speaks.

The renderer shows a persistent status bar (`AgentStatusBar`/`agentStatus.ts`) — Thinking / Responding /
Running: `<tool>` / Speaking — derived from `turn.*`/`chat.delta`/`tool.execute` events plus local TTS
playback state, always visible rather than buried in scrollback.

### Look

The same as the desktop app: its title bar (the window has no native frame), and the tokens, fonts, chat
messages and approval bar of `@yggdrasil/ui-kit`, in the default warm-dark theme. The composer's styles
are copied from app-desktop, which keeps them in its own stylesheet.

### Hands-free and spoken approvals

The **Hands-free** button keeps the microphone open. A request starts with the wake phrase (default
"avatar", configurable); for a few seconds after a reply none is needed. While something waits for
approval, what is heard is only an answer to it: the app reads the real command or path aloud,
ignores the microphone while it talks, and approves only on "confirmo" / "sí, adelante" /
"confirm". An unclear answer is asked once more; silence for 30 s denies. Settings → Hands-free sets
how much needs approval (deleting or replacing a file asks at every level).

The microphone is opened with echo cancellation over everything the computer plays, so videos and other
apps aren't heard as the user. Measured on a MacBook Pro's speakers and microphone, a clip that was
transcribed word for word came out as nothing. Not offered on Linux (use headphones there); it doesn't
cover a TV or other people.

Recognition is local: Silero VAD and NVIDIA Parakeet TDT 0.6b v3 (CC-BY-4.0) through `sherpa-onnx`,
in a separate process (`src/main/speech/`), ~670 MB to download and ~2 GB of memory. Replies use the
computer's own voices by default; Piper and the cloud services are alternatives in Settings → TTS.
Tried on macOS Apple Silicon with synthesized audio; not yet with a real microphone, nor on Intel
Macs, Windows or Linux.

### Speech-to-text (whisper.cpp)

`src/main/whisperServer.ts` manages a single persistent `whisper-server.exe` child process
(`ensureWhisperServer`) — started lazily on first push-to-talk and restarted only when the
binary/model/backend actually changes, so the model loads into RAM once instead of on every utterance.
Each transcription (`transcribeViaServer`) is a multipart POST to that server's local `/inference`
endpoint with the WAV the renderer recorded and resampled client-side (`src/renderer/src/mic/`).
`src/main/whisper.ts` handles locating/downloading model files.

Startup flags are `-bs 5 -bo 5 -nf`: whisper.cpp's temperature-fallback retry loop (`-nf` disables it)
dominates per-utterance latency far more than beam width does — measured ~10.5s → ~3.5s for a 4.6s clip
going from defaults to no-fallback alone; beam width was left at whisper.cpp's own default (5) since
trimming it to 2 measurably hurt transcription accuracy on real speech for a latency win that `-nf`
already delivered on its own. Settings → Whisper has a CPU/GPU (CUDA) backend toggle
(`resources/whisper/win/` vs `resources/whisper/win-gpu/`, separate binaries — DLL sets can't mix) — on
GPUs without tensor cores (some older ones) pass `-nfa` (no flash-attn) too, or it's dramatically
*slower* than CPU (over thirty times slower in testing); already set in
`ensureWhisperServer`'s spawn args unconditionally since it's a no-op on CPU-only builds.

### Text-to-speech (Piper)

`src/main/piper.ts` spawns `piper.exe` per utterance (no persistent server needed — Piper's own
reported real-time factor is ~0.08, i.e. ~12x faster than real-time on CPU, with only ~0.4-0.6s
voice-load overhead, far lighter than whisper's model). Text goes in over stdin, a WAV comes out via
`-f`; the renderer (`src/renderer/src/voice/useSpeaker.ts`) plays it with a plain `Audio` element. A
voice only speaks one language well (it's not multilingual like the whisper model) — Settings → Voice
lets you pick/download voices and switch anytime.

Piper's own project moved from a standalone-binary release (`rhasspy/piper`, archived, last release
2023.11.14) to a Python package (`OHF-Voice/piper1-gpl`) with no native CLI anymore. This app
deliberately still uses the old archived native build — same mature inference engine (nothing about
`.onnx` voice inference changed, only the Python packaging did), zero Python dependency, matches this
app's whisper.cpp integration shape. If that archived release ever disappears, an alternative would be
running Piper via Python + `piper1-gpl` as a small local HTTP server instead of a spawned binary.

Both whisper and piper settings live in the same `avatar-settings.json` in `userData`
(`src/main/whisperSettings.ts`, `src/main/piperSettings.ts`, nested under top-level fields and a
`"piper"` key respectively) — both read-modify-write that file rather than overwrite it, so saving one
never wipes the other's settings out from under it.

## Claude Code (your subscription)

Settings → Agent picks the engine. With **Claude Code** the same avatar is run by the `claude`
CLI installed and signed in on this computer, so it uses your Claude subscription, not an API key
(`ANTHROPIC_API_KEY` is not passed to it). It gets the avatar's instructions, and its browser and
desktop tools through the gateway (`harness.shareMcpTools`), under the same approvals. With
`harness.confirmDeletes`, deleting or overwriting a file asks even in `yolo`. The first request asks
to trust the app's folder. Switching engines starts a new conversation. The model is picked
there too (`opus`, `sonnet`, `haiku`; `default` is the CLI's own). **Extra instructions** are added to the
prompt the app builds for both engines.

## First-run setup

A new install opens on an eight-step setup: language, engine and model, your name, email (optional),
microphone, the assistant's name (which is the wake phrase, with its training), approvals and a summary.
The speech model starts downloading after the first step. Every step can be skipped, which leaves that
setting as it was, and it can be run again from Settings → General. Language and name start from the
desktop app's, if it is installed. Your name and email go into the assistant's prompt, so the model
provider receives them.

The wizard and Settings → Hands-free suggest a few names the recognizer gets right
(`src/renderer/src/voice/names.ts`); any other can be typed.

## Language

English or Spanish, in Settings → General; by default the computer's. It covers the screen (including the
shared ui-kit chat components), the system voice, the spoken approvals and the main process's messages.
The reply language still follows what the user speaks; saving Settings also updates the fallback for an
unclear one. Strings live in `src/renderer/src/i18n/`.

## Training the wake phrase

Settings → Hands-free → **Train the wake phrase**: say the name 8 times, then read a few ordinary
sentences. The other ways the recognizer wrote the name are then accepted too, except those ordinary
speech contains. Nothing is retrained and no audio is kept. The microphone picked there is the one
push-to-talk and hands-free use.

## Yggdrasil Desktop's panes and views

By name, in an open desktop project: list panes, read one, type into one ("escribe en el pane de jefe"),
and put a pane or a view such as the chat on screen (`desktop_show`). Showing needs a desktop that has the
`desktop.show` gateway method; the other three work with older ones.

## Setting up whisper.cpp (required for voice input; text chat still works without it)

The repository does **not** include a whisper.cpp binary (`resources/whisper/` is gitignored). Get one
of:

- Build `whisper.cpp` from source (`cmake -B build && cmake --build build --config Release`) and copy
  the resulting `whisper-server.exe` **and its DLLs** (ggml*.dll, whisper.dll) into
  `resources/whisper/win/` (or `resources/whisper/win-gpu/` for a CUDA build) — the app auto-detects it
  there per the Settings → Whisper backend toggle.
- Download a prebuilt Windows release from the `whisper.cpp` GitHub releases page (`whisper-bin-x64.zip`
  for CPU, `whisper-cublas-*-bin-x64.zip` for CUDA) and point Settings → Whisper → "whisper-server.exe
  path" at the extracted `whisper-server.exe` directly (its sibling DLLs must stay next to it).

It must be `whisper-server.exe`, not `whisper-cli.exe`.

Models are **not** bundled either (100MB–1.5GB each) — download the size you want from Settings →
Whisper; fetched from `https://huggingface.co/ggerganov/whisper.cpp` into `userData/whisper/models/`.
Use a **multilingual** variant (e.g. `small`, not `small.en`) for any language other than English.

## Setting up Piper (required for voice replies; text still shows without it)

The repository does not include Piper either (`resources/piper/` is gitignored). To get `piper.exe`,
its DLLs and `espeak-ng-data/`, download `piper_windows_amd64.zip` from `rhasspy/piper`'s GitHub
releases (tag `2023.11.14-2` — that repo's last release, since development moved to a Python-only
package, see "Architecture" above) and extract into `resources/piper/win/`, or point Settings →
Voice → "piper.exe path" at wherever you put it.

Voices are downloaded from `https://huggingface.co/rhasspy/piper-voices` into `userData/piper/voices/`
via Settings → Voice — `PIPER_VOICES` in `src/main/piper.ts` is a curated shortlist (currently one
English, one Spanish "medium"-quality voice); add more entries there if you need other
languages/voices from that same repo.

## Dev

```bash
pnpm --filter @yggdrasil/app-avatar dev
pnpm --filter @yggdrasil/app-avatar typecheck
pnpm --filter @yggdrasil/app-avatar dist   # installer for the computer it runs on, in release/
```

## Deferred

- 3D `.glb` avatar rendering (React Three Fiber + Ready Player Me) + lipsync/visemes driven by TTS
  output.
- Bundling the native `@yggdrasil/provider-anthropic` plugin: it exists in the monorepo, but this app
  doesn't depend on it, so Claude works here only via `provider-openai-compat` pointed at an
  OpenAI-compatible endpoint.
- Mobile builds.

## Releasing

Set the version in `package.json` and push the tag `app-avatar-v<version>` to the public repository:
`release-avatar.yml` builds the Apple silicon, Intel, Windows and Linux installers and publishes them. That release is
never marked "latest", which belongs to the desktop app's updates. Run the workflow by hand to check the
build without releasing.

## Windows and Linux

The release workflow builds an NSIS installer (Windows) and an AppImage and a `.deb` (Linux), each on its
own runner. Install them with `scripts/install-avatar.sh` (Linux) or `scripts/install-avatar.ps1`
(Windows), the same one-line commands as the desktop app's. They load the speech library in CI, and the
installers are tested there, but nobody has used the app by voice on those systems yet:
microphone, voices, the Claude engine and the browser are untested there. Things to know:

- Linux often has no system voices, so replies can't be read aloud and spoken approvals don't work; pick a
  cloud voice in Settings → Voice, or install `speech-dispatcher` with a voice such as `espeak-ng`.
- The browser needs Node.js and Google Chrome installed. Under Wayland a window can't be placed by the app,
  so "arrange" and the side-by-side browser don't move anything.
- The AppImage needs FUSE 2.
- To open the desktop app by voice, it must be installed (it registers `yggdrasil://`).

## Installing a macOS build

`dist` on a Mac writes `release/Yggdrasil-Avatar-<version>-<arch>.dmg` for that Mac's architecture. It is
signed ad-hoc, so a downloaded copy shows the "unidentified developer" warning. The app takes the `PATH`
of your shell when it starts; the browser needs Node installed (`npx`), and the Claude engine needs
`claude`. It uses the same data folder as `dev`, so don't run both at once.
