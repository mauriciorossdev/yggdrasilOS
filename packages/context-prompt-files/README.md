# @yggdrasil/context-prompt-files

## Purpose

Read-only context provider that loads static Markdown "prompt" files from one or more configured
directories and concatenates their content into a system block — a directory of reusable
persona/instruction snippets rather than dynamic memory. Scans the top level (non-recursive) of
each configured directory for `*.md` files, sorted by filename, and joins their contents with `---`
separators; empty files are skipped.

## Public API

`packages/context-prompt-files/src/index.ts` exports:

- `promptFilesProvider: ContextProvider` — `id: "prompt-files"`, `priority: 0` (the lowest priority
  number of any of the four provider packages, so — per `context-runtime`'s ascending sort — its
  content sorts first among them). Returns `[]` if no directory yields any content; otherwise one
  block (cacheable, `ttlMs: 300_000`).
- `promptFilesPlugin` / `default` — a `YggdrasilPlugin` (id `"context-prompt-files"`) whose
  `register(api)` only calls `api.registerContextProvider(promptFilesProvider)`.

## Depends on

- `@yggdrasil/context-sdk` — types.
- `@yggdrasil/sdk` — `definePlugin`.

## Used by

The kernel's plugin loader discovers the package through its `yggdrasil.plugin.json` manifest when
it is on the plugin search paths. The provider only adds context for agents that list `prompt-files`
in `contextProviders` (or when it is in `context.defaultProviders`). The example configs
(`yggdrasil.config.example.json`, `yggdrasil.config.remote-example.json`) enable it.

## Configuration

`ctx.config.paths` (string[], optional) — directories to scan for `*.md` files, each resolved
relative to `ctx.workspaceRoot`. Default: `["prompts"]`.

`@yggdrasil/context-runtime` looks this config up by provider id, so set it under
`pluginConfig["prompt-files"]`. A `pluginConfig["context-prompt-files"]` entry (the plugin id, as
the example configs use) does not reach `assemble()`.

## Extending / what's safe to change

- To support non-Markdown files, adjust the `extname(e.name) === ".md"` filter in `findMdFiles`.
- To scan subdirectories, `findMdFiles` would need to walk recursively — currently it only reads
  the top level of each configured directory.
- To activate: add `prompt-files` to an agent's `contextProviders` or to
  `context.defaultProviders`.
