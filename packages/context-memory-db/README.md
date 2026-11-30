# @yggdrasil/context-memory-db

## Purpose

SQLite-backed (`better-sqlite3`) persistent memory and search index. One plugin
(`context-memory-db`) that provides:

1. A `ContextProvider` (`memory-db`) that injects the agent's stored memories as a `## Memories`
   system block.
2. Agent tools to manage memories and to index and search text (FTS5).
3. Gateway RPC methods, so memories can be managed from a UI or another client.
4. A service that reindexes project files when they change.

## Public API

`packages/context-memory-db/src/index.ts` exports:

- `memoryDbProvider: ContextProvider` — `id: "memory-db"`, `priority: 20`. `assemble(ctx)` opens
  the DB (`ctx.config.dbPath`, workspace-relative), queries memories for `ctx.agentId` (rows with
  matching `agent_id` or `agent_id IS NULL`, ordered by `relevance DESC, updated_at DESC`, limit
  20), and formats them as a bullet list (`- #id [type] content`). Returns `[]` if there are none.
  Cacheable, `ttlMs: 60_000`.
- `memoryDbPlugin` / `default` — a `YggdrasilPlugin` (id `"context-memory-db"`) whose `register(api)`
  registers:
  - the context provider
  - the tools `memory_add`, `memory_list`, `memory_search`, `memory_update`, `memory_remove`,
    `project_index`, `project_search`, `project_index_all` and `plugin_data_search`
  - the gateway methods `memory.add`, `memory.list`, `memory.update`, `memory.remove` and
    `project_index_all` (the latter emits `project_index.progress` events)
  - the service `context-memory-db-watcher`, which reindexes files reported by the gateway's
    `fs.contentChanged` event; its `stop()` unsubscribes
- For hosts that use the package without loading the plugin: `getMemoryDb`, `closeMemoryDb`,
  `indexAllPluginStorage`, `indexPluginStorageKey`, `searchProjectFiles`, and the tool definitions
  `memoryAddTool`, `memoryListTool`, `memorySearchTool`, `memoryUpdateTool`, `memoryRemoveTool`,
  `pluginDataSearchTool`.

`src/db.ts` implements the storage layer (open/close, memory CRUD and search, file and
plugin-storage indexing) and the `MemoryRow` type
(`{ id, agent_id, content, type, created_at, updated_at, relevance }`).

Schema: a `memories` table (indexed on `agent_id`), an FTS5 table `project_index`, and
`project_index_meta` (file mtimes, for incremental reindexing), in WAL journal mode. Default file
location is `<workspaceRoot>/.yggdrasil/memory.db` (directory created if missing). `getMemoryDb`
caches one handle per database file path; `closeMemoryDb()` closes them all, or just one if given a
workspace root.

## Depends on

- `@yggdrasil/context-sdk` — `ContextProvider`, `ContextBlock`, `ContextProviderContext` types.
- `@yggdrasil/sdk` — `definePlugin`.
- `@yggdrasil/tools-sdk` — `defineTool`.
- `better-sqlite3` (runtime), `@types/better-sqlite3` (dev).
- `ignore` — `.gitignore` matching while indexing.

## Used by

- The kernel's plugin loader, which discovers the package through its `yggdrasil.plugin.json`
  manifest when it is on the plugin search paths. The provider only adds context for agents that
  list `memory-db` in `contextProviders` (or when it is in `context.defaultProviders`), as the
  `assistant` agent in `deploy/gateway-template/yggdrasil.config.json` does.
- `packages/app-desktop`'s main process, which imports it directly to index plugin storage
  (`pluginStorageIndex.ts`) and to expose the memory tools over MCP (`memoryControlMcpShim.ts`).
- The web console's Memory page, through the `memory.*` gateway methods.

## Configuration

| Field | Meaning |
|-------|---------|
| `dbPath` | SQLite file, relative to the workspace root. Default `.yggdrasil/memory.db`. |
| `extensions` | File extensions to index; replaces the default list. |
| `watch` | Set to `false` to disable reindexing on file changes. |

The tools, gateway methods and watcher read `pluginConfig["context-memory-db"]`. The context
provider is different: `@yggdrasil/context-runtime` looks its config up by provider id, so it reads
`pluginConfig["memory-db"].dbPath`. If you change `dbPath`, set it under both keys.

## Extending / what's safe to change

- To swap the storage backend (e.g. Postgres instead of SQLite), replace the internals of
  `src/db.ts` while keeping the `MemoryRow` shape and function signatures, so `index.ts` doesn't
  need to change. Alternatively, write a sibling package with its own `ContextProvider` and its own
  `memory.*` gateway methods.
