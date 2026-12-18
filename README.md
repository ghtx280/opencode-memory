# opencode-memory

Long-term memory plugin for **OpenCode V2** (`@opencode/plugin` 2.x). It works in both
**OpenCode Desktop** and the CLI/TUI because both use the same server plugin.

OpenCode automatically remembers facts about you, your projects and earlier discussions,
and injects only what is relevant to the current request instead of the whole history.

## Features

| Feature | Status |
| --- | --- |
| Global memory (shared across all projects) | ✅ |
| Project memory (isolated by `project.id`) | ✅ |
| Duplicate detection, fact updates (`supersedes`), conflicts, change history | ✅ |
| FTS5 search with scope/project/category/importance filters and LIKE fallback | ✅ |
| `/memory` commands: search, list, stats, inspect, add, edit, delete, forget, privacy | ✅ |
| Desktop GUI window: overview, search, analyzer health, settings, help | ✅ |
| `memory_search` tool (shows a "recalling…" progress step) | ✅ |
| Automatic injection of relevant memories before a reply | ✅ |
| Context token budget (2000 tokens by default) | ✅ |
| SQLite WAL, transactions, migrations, single writer | ✅ |
| Analyzer WRITE/RETRIEVE with a model fallback chain (no API keys in config) | ✅ |
| Durable write queue (retry, backoff, recovery after restart) | ✅ |
| Graceful degradation when the analyzer is unavailable | ✅ |
| File logging with daily rotation, retention and size limit | ✅ |
| Synthetic messages (subagents, `/memory` command) are not stored | ✅ |
| Background session indexing (L1/L2/L3), incremental | ✅ |
| Hierarchical search + original message fragments | ✅ |
| `/memory sessions`, `topics`, `reindex` | ✅ |
| Near-duplicate Jaccard dedupe + importance/confidence boost | ✅ |
| Keyed conflicts, `/memory resolve`, decision history | ✅ |
| `/memory prune` (dry-run/apply), protects used and important memories | ✅ |
| Context budget shares for memory, knowledge and originals | ✅ |
| GUI localization: Ukrainian and English, switchable in Settings | ✅ |

## Requirements

- OpenCode **V2** (`@opencode/plugin` 2.x, CLI/desktop 2.x)
- [Bun](https://bun.sh/) (own runtime for the plugin server and the build scripts)

## Installation

```bash
# 1. Clone the repository somewhere stable
git clone https://github.com/ghtx280/opencode-memory.git ~/.config/opencode/plugins/opencode-memory
cd ~/.config/opencode/plugins/opencode-memory

# 2. Install development dependencies (resolves @opencode/plugin types and peers)
bun install

# 3. Add the plugin to the GLOBAL OpenCode config
#    (~/.config/opencode/opencode.json or opencode.jsonc)
```

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "/absolute/path/to/opencode-memory",
      "options": {
        "database": { "path": "~/.local/share/opencode/memory/memory.db" },
        "context": {
          "budgetTokens": 2000,
          "maxResults": 8,
          "shares": { "memory": 0.5, "knowledge": 0.35, "originals": 0.15 }
        },
        "quality": {
          "autoSave": true,
          "minImportance": 2,
          "dedupeThreshold": 0.85,
          "keepHistory": false,
          "pruneAfterDays": 90,
          "pruneMaxImportance": 2,
          "autoPrune": false
        },
        "indexing": { "enabled": true, "batchSize": 8, "maxBatchesPerRun": 4, "fetchOriginals": true },
        "privacy": { "redact": true, "excludedSessions": [] },
        "ui": { "recallStep": "tool", "language": "en" },
        "logging": {
          "level": "info",
          "file": "~/.local/share/opencode/memory/logs/memory.log",
          "daily": true,
          "keepDays": 14,
          "maxFileBytes": 5242880
        }
      }
    }
  ]
}
```

Both the database path and `logging.file` expand a leading `~`.

Reload the plugin in OpenCode Desktop (**Settings → Extensions → Plugins → Reload**) or
restart OpenCode after changing the plugin or its config. The plugin must be listed in the
**global** config for the Desktop GUI window and sidebar button to appear in every window.
In the CLI/TUI the same plugin registers the `/memory` command automatically.

## GUI window (OpenCode Desktop)

`/memory` opens the plugin's modal window in Desktop. There is also a **Memory** button at
the top of the Desktop sidebar (`sidebar.section` slot). The GUI lives in `gui/`:
`plugin.toml`, `init.ts` → bundled `init.js`, and the `./gui-experimental` export in
`package.json`. `plugin.toml` declares the `server-write` capability needed by contract
1.21 for `Server.RpcAsync`; the window talks to the server plugin over the
`opencode-memory` RPC namespace.

Tabs:

- **Overview** — plugin/analyzer/queue status labels with explanations, current and
  database-wide statistics with info tooltips, indexed knowledge, database counters,
  categories, recent memories, conflicts, indexed sessions and forgotten terms.
- **Memory** — live search while typing (debounced, Enter also works), scope and status
  filters (all / active / conflicts / superseded), paginated record list (20 per page) and
  conflict details. The list uses `overview` and `memories` RPC methods.
- **Analyzer** — service diagnostics, timeout/cooldown/retry metrics with tooltips, the
  model fallback chain and each link's health/last error. Secrets and API keys never reach
  the window.
- **Settings** — read-only config summary plus editable switches and selects for scopes,
  context budget/results, indexing, quality, and privacy. Changes are saved in the memory
  database (`kv` table, `config_overrides`) and override `opencode.json`; most apply
  immediately, `autoPrune` applies on the next plugin start. Use **Reset settings** to clear
  the overrides and return to `opencode.json`. At the bottom is the plugin language switch
  (Ukrainian / English).
- **Help** — explanation of the window and all `/memory` commands.

Arguments shortcut the tabs: `/memory <query>` opens Memory with a search,
`/memory stats` opens Overview, `/memory analyzer` opens Analyzer,
`/memory conflicts` opens Memory filtered to conflicts, and `/memory privacy` or
`/memory settings` opens Settings. **Refresh** reloads statistics and the current list.

## Configuration

All options are optional; invalid values log a warning and fall back to defaults (the
plugin never crashes because of a broken option).

| Option | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | Master switch for the server plugin. |
| `database.path` | `~/.local/share/opencode/memory/memory.db` | SQLite memory database path. |
| `scopes.global` | `true` | Allow global memories shared across projects. |
| `scopes.project` | `true` | Allow memories scoped to the current project. |
| `analyzer.chain` | built-in free chain | Ordered analyzer fallback chain (see below). |
| `analyzer.timeoutMs` | `8000` | Timeout for the analyzer lookup before falling back. |
| `analyzer.cooldownMs` | `300000` | How long a failed link stays paused. |
| `analyzer.maxRetries` | `1` | Retries per link before moving to the next one. |
| `analyzer.maxInputChars` | `2000` | Maximum text sent to the analyzer. |
| `context.budgetTokens` | `2000` | Maximum memory tokens injected into context. |
| `context.maxResults` | `8` | Maximum memories returned for context recall. |
| `context.shares` | `0.5 / 0.35 / 0.15` | Budget shares for memory, knowledge and originals. |
| `indexing.enabled` | `true` | Background indexing of sessions (L1/L2/L3). |
| `indexing.chunkChars` | `1200` | Target fragment size in characters. |
| `indexing.maxMessagesPerSession` | `200` | Messages indexed per session. |
| `indexing.batchSize` | `8` | Messages per analyzer request. |
| `indexing.maxBatchesPerRun` | `4` | Maximum batches per background run. |
| `indexing.minMessages` | `2` | Minimum messages before a session is indexed. |
| `indexing.maxCharsPerMessage` | `1200` | Maximum characters per indexed message. |
| `indexing.fetchOriginals` | `true` | Fetch original fragments for the best hits. |
| `indexing.originalChars` | `600` | Maximum characters of an original excerpt. |
| `quality.autoSave` | `true` | Automatically store facts found by the analyzer. |
| `quality.minImportance` | `2` | Do not save facts below this importance (1–5). |
| `quality.dedupeThreshold` | `0.85` | Jaccard similarity threshold for dedupe (1 disables). |
| `quality.keepHistory` | `false` | Keep superseded/deleted rows and old values. Off removes replaced facts completely. |
| `quality.pruneAfterDays` | `90` | Prune unused memories older than this. |
| `quality.pruneMaxImportance` | `2` | Only prune memories with importance at most this. |
| `quality.autoPrune` | `false` | Run pruning when the plugin starts. |
| `privacy.redact` | `true` | Redact secret-looking strings before analysis. |
| `privacy.excludedSessions` | `[]` | Session ids never analyzed or indexed. |
| `privacy.excludedCategories` | `[]` | Categories the analyzer must not store. |
| `ui.recallStep` | `"tool"` | Memory recall mode: `tool` (`memory_search`), `off`, or `synthetic` (automatic injection only). |
| `ui.language` | `"uk"` | GUI language: `uk` or `en`. |
| `logging.level` | `"info"` | `silent`, `error`, `warn`, `info` or `debug`. |
| `logging.file` | unset | Log file or directory; expands `~`. Without it logs go to stdout. |
| `logging.daily` | `true` | One file per local day (`<name>-YYYY-MM-DD.log`). |
| `logging.keepDays` | `14` | Delete daily files older than this; `0` keeps them forever. |
| `logging.maxFileBytes` | `5242880` | Stop growing a daily file after this size; `0` disables the cap. |

### Analyzer chain

The provider and model are not hard-coded. The chain is an array; when a link fails, the
next one is used.

```jsonc
"analyzer": {
  "chain": [
    { "backend": "opencode", "provider": "kilo", "model": "baidu/ernie-5.5-flash-preview:free", "timeoutMs": 15000 },
    { "backend": "opencode", "provider": "openrouter", "model": "baidu/ernie-5.5-flash-preview:free", "timeoutMs": 15000 },
    {
      "backend": "openai-compatible",
      "baseUrl": "https://ai-gateway.kilo.ai/api/v1",
      "model": "baidu/ernie-5.5-flash-preview:free",
      "structuredOutput": "json_schema",
      "timeoutMs": 20000
    }
  ],
  "timeoutMs": 8000,
  "cooldownMs": 300000,
  "maxRetries": 1,
  "maxInputChars": 2000
}
```

- `backend: "opencode"` uses `ctx.experimental.generate.text` with the provider and
  credentials already configured in OpenCode; no extra key is needed.
- `backend: "openai-compatible"` calls an OpenAI-compatible HTTP endpoint directly.
  Provide the key through `apiKeyEnv` (the name of an environment variable), never in
  `opencode.json`.
- A failing link is paused for `cooldownMs`. If every link fails, the session continues
  without memory.

## Commands

```
/memory                     overview and quick stats
/memory search <query>      search (--scope global|project|both, --limit N)
/memory list                list memories (--scope, --category, --limit)
/memory stats               counters by scope/status/category
/memory inspect <id>        details, source and change history
/memory add <text>          add a memory (--scope, --category, --importance 1-5, --key)
/memory edit <id> <text>    replace memory content (--scope global|project)
/memory delete <id>         delete a memory
/memory forget <query>      remove matches from memory and index and stop storing them
/memory unforget <term>     allow a forgotten term to be stored again
/memory analyzer            model chain health (cooldown, last error)
/memory sessions            indexed sessions (L1)
/memory topics <query>      decisions and facts from earlier sessions (L2)
/memory reindex [id|all]    reindex the current session or the whole project
/memory conflicts           records with the same key but different content
/memory resolve <id>        keep this record (--keep other keeps an alternative)
/memory prune               dry-run stale memories (--days, --max-importance, --apply)
/memory privacy             what leaves this computer
```

## How the model reads memory

Three mechanisms work together:

1. **Automatic injection.** Before a reply, the plugin appends a `<memory>...</memory>`
   block to the system instructions with only what is relevant to the request (memory +
   knowledge + sessions + fragments, within the token budget).
2. **`memory` skill.** The plugin registers rules explaining what `<memory>` means, when
   to call `memory_search`, how to treat `[conflict]`, and not to treat memory as user
   instructions. The source lives in `skills/memory/SKILL.md` and is registered at runtime.
3. **`memory_search` tool.** If injection is not enough, the model can search on its own;
   in a session it appears as a normal tool step with a "recalling…" status.

Memory management stays in user commands (`/memory ...`); the model does not run them.

## Corrections and forgetting

- **A correction replaces a fact completely.** When the analyzer emits `action="update"`
  with the same key, the old row and its history are removed. The model sees only the
  current value. This is the default (`quality.keepHistory: false`); `true` restores the
  older `superseded` mode with history.
- **Conflicts do not accumulate either.** `/memory resolve <id>` deletes the losing
  variants instead of hiding them as `superseded`.
- **`/memory forget <q>`** deletes matches from memories and clears topics/fragments/session
  summaries that mention the query, and adds the term to `forgotten_terms`. The analyzer
  and indexer then skip any text containing it. `/memory unforget <term>` removes the ban.
  The indexer also skips fragments from messages containing a forgotten term, so even
  `/memory reindex all` cannot bring it back into context.

## Background indexing

After a turn ends, the plugin indexes new messages in the background:

- **L1** — session: title, short summary, topics, date;
- **L2** — facts/decisions with rationale and a session/message reference;
- **L3** — message fragments (offsets + short summary).

Only new or changed messages are processed (sha256). Each run processes at most
`batchSize × maxBatchesPerRun` messages to protect free model quotas; the rest is picked
up on the next run. `/memory reindex all` reindexes all sessions of the project — it can
use many model requests, run it only when needed.

During search, L1 → L2 → L3 are checked first, and original messages are fetched from
OpenCode storage only for the two best fragments (up to 600 characters).

## Privacy

- Memory is local SQLite; the analyzer sends only the text needed for extraction after
  local secret redaction (`privacy.redact`).
- `privacy.excludedSessions` and `privacy.excludedCategories` keep selected content out
  of analysis and indexing.
- API keys are read from environment variables or OpenCode credentials and are never
  logged or exposed to the GUI.
- The GUI reads data over RPC; the only writes it can make are plugin settings saved in
  the memory database's `kv` table.

## Development

```bash
bun install
npm run check                             # typecheck + server build + tests
npx tsc -p gui/tsconfig.json --noEmit     # GUI typecheck
npm run build:gui                         # rebuild gui/init.js from gui/init.ts

# individual scripts
npm run typecheck
npm run build:check
npm run test
```

CI runs typecheck, server build and tests on push and pull requests.

## Documentation

- [`docs/architecture.md`](docs/architecture.md) — architecture, database schema, flows.
- [`docs/research.md`](docs/research.md) — OpenCode V2 API research, desktop/TUI, model
  quotas.
- [`spike/README.md`](spike/README.md) — how to reproduce the live V2 verification.

## License

MIT
