# Architecture of `opencode-memory`

Implementation plan based on verified OpenCode V2 capabilities
(see [`docs/research.md`](research.md)). Each section describes an **implemented** (at the time of writing —
the spike) or **planned** mechanism; nothing is presented as working without verification.

---

## 1. Principles

1. **Don't load everything.** Only what is relevant to the request enters the context, within the token budget.
2. **Memory does not block work.** Any memory failure (Analyzer, DB, search) does not break the session.
3. **The source is always visible.** Every memory has a reference to its session/message.
4. **Project memory does not leak.** `scope=project` records live under `project_id`.
5. **Minimum external data.** Only what is needed for analysis goes to OpenRouter, after redaction.

## 2. Module structure

```
src/
  index.ts              # Plugin.define: hook/command registration, initialization
  rpc.ts                # Rpc.define("opencode-memory") — GUI ↔ server contract
  gui.tsx               # GUI part for desktop (Panel + Command), build → dist/gui-experimental.cjs
  config.ts             # option + env normalization, validation, defaults
  logging.ts            # logger without sensitive data (redaction) + daily files with rotation
  db/
    sqlite.ts           # bun:sqlite | node:sqlite adapter  [implemented]
    database.ts         # connection, WAL, migrations, write mutex
    migrations.ts       # array of schema versions (user_version)
  memory/
    types.ts            # Memory, Scope, Category, sources
    store.ts            # memories CRUD, dedupe, update, history, deletion
    search.ts           # FTS5 search + filters (scope/project/category/date/importance)
    quality.ts          # normalization, similarity duplicates, conflicts, importance
  analyzer/
    schema.ts           # response JSON schema + validator
    client.ts           # OpenRouter client (fetch, timeout, retry, 429)
    prompt.ts           # analyzer system prompt
  context/
    builder.ts          # assembly of compact context within the token budget
    injector.ts         # injection into context hook (once per turn)
  indexing/
    indexer.ts          # background session indexing (incremental)
    chunker.ts          # splitting messages into logical fragments
    summarizer.ts       # L1/L2/L3 descriptions via analyzer
  privacy/
    redact.ts           # local filter for sensitive information
    policy.ts           # exclusions of sessions/categories going externally
  commands/
    memory.ts           # "memory" command + subcommand parser (TUI/desktop/CLI)
  queue/
    writer.ts           # asynchronous write queue with retry/backoff
```

Principle: no module imports `@opencode/plugin` (except `index.ts` and types) — business logic
is testable without a server.

### 2.1 Package structure (desktop + CLI)

```jsonc
{
  "name": "opencode-memory",
  "type": "module",
  "exports": {
    ".": "./src/index.ts",                       // server part (works in both desktop and terminal)
    "./rpc": "./src/rpc.ts",                     // contract for GUI/TUI/external clients
    "./gui-experimental": "./dist/gui-experimental.cjs"   // native desktop UI (bundle required)
  },
  "files": ["src", "dist"],
  "devDependencies": {
    "@opencode/plugin": "2.3.2",
    "vite": "^7", "vite-plugin-solid": "^2", "solid-js": "^1.9"   // for GUI build only
  }
}
```

- The server part is the **single source of truth** for memory: it runs in the server that serves
  both desktop and terminal (currently this is the same process — see `docs/research.md` §11).
- The GUI part is presentation only: it reads data via `ctx.client.rpc(Memory)` and has no state of its own.
- The plugin must be listed in the **global** `~/.config/opencode/opencode.json(c)` so that the GUI part
  appears in every desktop window.

## 3. Database schema (SQLite + FTS5)

File: `~/.local/share/opencode/memory/memory.db` (XDG), `PRAGMA journal_mode=WAL`,
`PRAGMA foreign_keys=ON`, `PRAGMA busy_timeout=5000`.

```sql
-- main memories
CREATE TABLE memories (
  id            INTEGER PRIMARY KEY,
  scope         TEXT NOT NULL,          -- 'global' | 'project'
  project_id    TEXT,                   -- NULL for global
  category      TEXT NOT NULL,          -- global: identity|preferences|technical|personal|goals|other
                                      -- project: architecture|technical-decisions|dependencies|
                                      --           configuration|conventions|todo|bugs-solutions|other
  content       TEXT NOT NULL,          -- canonical text of the fact
  key           TEXT,                   -- normalized topic key (for updates/conflicts)
  content_hash  TEXT NOT NULL,          -- sha256 of the normalized text
  importance    INTEGER NOT NULL,       -- 1..5
  confidence    REAL NOT NULL,          -- 0..1
  status        TEXT NOT NULL,          -- 'active' | 'superseded' | 'deleted' | 'conflicted'
  source_type   TEXT NOT NULL,          -- 'conversation' | 'session' | 'manual'
  source_session_id  TEXT,
  source_message_id  TEXT,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  last_used_at  INTEGER,
  use_count     INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_memories_scope_project ON memories(scope, project_id, status);
CREATE INDEX idx_memories_category ON memories(category, status);
CREATE UNIQUE INDEX idx_memories_hash ON memories(scope, IFNULL(project_id,''), content_hash);

-- history of changes to important facts
CREATE TABLE memory_history (
  id INTEGER PRIMARY KEY, memory_id INTEGER NOT NULL REFERENCES memories(id),
  action TEXT NOT NULL,            -- 'created'|'updated'|'superseded'|'deleted'|'conflict'
  old_content TEXT, new_content TEXT, reason TEXT, created_at INTEGER NOT NULL
);

-- search
CREATE VIRTUAL TABLE memories_fts USING fts5(content, content='memories', content_rowid='id');
CREATE TRIGGER memories_ai AFTER INSERT ON memories BEGIN
  INSERT INTO memories_fts(rowid, content) VALUES (new.id, new.content);
END;
CREATE TRIGGER memories_ad AFTER DELETE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, content) VALUES('delete', old.id, old.content);
END;
CREATE TRIGGER memories_au AFTER UPDATE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, content) VALUES('delete', old.id, old.content);
  INSERT INTO memories_fts(rowid, content) VALUES (new.id, new.content);
END;

-- L1: session index
CREATE TABLE sessions (
  session_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT,
  summary TEXT, topics TEXT, message_count INTEGER, chunk_count INTEGER,
  indexed_through TEXT,             -- id of the last indexed message
  created_at INTEGER, updated_at INTEGER
);
CREATE VIRTUAL TABLE sessions_fts USING fts5(title, summary, topics);

-- L2: topics and knowledge
CREATE TABLE topics (
  id INTEGER PRIMARY KEY, session_id TEXT, project_id TEXT NOT NULL,
  title TEXT NOT NULL, summary TEXT, kind TEXT,  -- 'topic'|'fact'|'decision'|'conclusion'
  rationale TEXT, source_message_id TEXT, created_at INTEGER
);
CREATE VIRTUAL TABLE topics_fts USING fts5(title, summary, rationale);

-- L3: message fragments
CREATE TABLE chunks (
  id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, project_id TEXT NOT NULL,
  message_id TEXT NOT NULL, message_index INTEGER NOT NULL,
  role TEXT NOT NULL, summary TEXT NOT NULL, preview TEXT,
  start INTEGER, end INTEGER, created_at INTEGER
);
CREATE VIRTUAL TABLE chunks_fts USING fts5(summary, preview);

-- incremental indexing
CREATE TABLE indexed_messages (
  message_id TEXT PRIMARY KEY, session_id TEXT NOT NULL,
  hash TEXT NOT NULL, indexed_at INTEGER NOT NULL
);

-- write queue (survives restart)
CREATE TABLE pending_writes (
  id INTEGER PRIMARY KEY, payload TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL, created_at INTEGER NOT NULL
);

-- service data
CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
```

Migrations — an array of objects `{ version, up(db) }`, applied via `PRAGMA user_version`;
each migration runs in a single transaction.

### 3.1 Search hierarchy

| Level | Table | What it provides | When we open it |
| --- | --- | --- | --- |
| L1 | `sessions` + `sessions_fts` | which session is about the topic | always, first step |
| L2 | `topics` + `topics_fts` | topics, facts, decisions, rationales | if L1 produced candidates |
| L3 | `chunks` + `chunks_fts` | specific fragment + `message_id` | if a quote/details are needed |
| Original | `ctx.session.context()` | original message text | only when L2/L3 is insufficient |

Search is always filtered: `scope`, `project_id`, `category`, `importance >= min`, date.

## 4. Configuration

Plugin options (`opencode.json` → `plugins[].options`) + env variables.

```jsonc
{
  "plugins": [
    {
      "package": "opencode-memory",
      "options": {
        "enabled": true,
        "database": { "path": "~/.local/share/opencode/memory/memory.db" },
        "openrouter": {
          "model": "baidu/ernie-5.5-flash-preview:free",
          "baseUrl": "https://openrouter.ai/api/v1",
          "apiKeyEnv": "OPENROUTER_API_KEY",     // key from env only
          "useOpenCodeCredential": true,          // fallback: ctx.integration.connection("openrouter")
          "structuredOutput": "auto"              // 'json_schema' | 'json_object' | 'auto'
        },
        "timeouts": { "analyzerMs": 8000, "searchMs": 2000, "indexingMs": 120000 },
        "context": { "budgetTokens": 2000, "maxResults": 8, "injectMode": "system" },
        "scopes": { "global": true, "project": true },
        "indexing": { "enabled": true, "maxMessagesPerSession": 200, "chunkChars": 1200 },
        "quality": { "autoSave": true, "minImportance": 2, "dedupeThreshold": 0.85 },
        "privacy": {
          "redact": true,
          "excludedSessions": [],
          "excludedCategories": [],
          "externalAnalysisCategories": ["identity","preferences","technical","personal","goals","other",
                                        "architecture","technical-decisions","dependencies","configuration",
                                        "conventions","todo","bugs-solutions"]
        },
        "logging": {
          "level": "info",
          "file": "~/.local/share/opencode/memory/logs/memory.log", // or a directory
          "daily": true,          // memory-YYYY-MM-DD.log
          "keepDays": 14,         // older files are deleted
          "maxFileBytes": 5242880 // after the limit, the day's file stops growing
        }
      }
    }
  ]
}
```

Rules:

- The **API key** is taken from `OPENROUTER_API_KEY` (env) or from the active OpenCode integration.
  The key is **never** written to the DB, logged, or included in `ctx.options`.
- `enabled: false` or a missing key → the plugin runs in "read-only / no-op" mode:
  search and local commands work, automatic analysis does not.
- All values have defaults; an invalid option → warning to the log + default (no crash).
- `logging.file`: if it is a directory, files are named `memory-YYYY-MM-DD.log`; `keepDays`
  limits history depth, `maxFileBytes` — the size of a single day. Logs are written synchronously,
  but their volume is bounded (one or two lines per turn at `info` level).

## 5. Flows

### 5.1 New message → WRITE + RETRIEVE

```
prompt hook (async)
  └─► MemoryService.handlePrompt(sessionID, messageID, text)
        1. privacy.redact(text)                     — locally, without external calls
        2. if session/category excluded → skip
        3. analyzer.analyze({ text, projectId, existingKeys })   ← the only external call
             • timeout (timeouts.analyzerMs), max 1 retry with backoff
             • 429/5xx → return "unknown" (do not block), count errors
             • validate response with JSON schema; invalid JSON → 1 retry with stricter prompt → skip
        4. WRITE: facts[] → queue.enqueue(writeFact)             ← asynchronous, non-blocking
        5. RETRIEVE: queries[] → search.global + search.project
             → buildContext(...) within the token budget
             → pending.set(sessionID, { messageID, snippet })
```

The analyzer is called in **one** request and returns both `write` and `retrieve` (as in the requirements).

### 5.2 Context injection

```
context hook (async)
  └─► MemoryService.buildInjection(sessionID, event.messages)
        • last user message → its id (msg_…)
        • if id != last analyzed → inject (once per turn)
        • otherwise — nothing (do not duplicate in the agent loop)
        • fallback: if prompt hook did not fire (e.g. a command) — analyze right here
        • event.system.push({ type: "text", text: "<memory>…</memory>" })
```

The injected block has provenance markers:

```
<memory scope="global" category="technical">
- User prefers Kysely over Prisma  [source: session ses_x / msg_y]
</memory>
```

`injectMode`:
- `system` (default) — `event.system.push`;
- `user` — added as a message in `event.messages` (user channel; safer against
  prompt-injection, but changes turn numbering).

### 5.3 Background indexing (Stage 4)

```
experimental.idle hook (fallback: session.idle event)
  └─► Indexer.indexSession(sessionID)
        • ctx.session.context({sessionID}) → messages
        • filter: user/assistant/synthetic, without tool dumps and large attachments
        • for each new/changed message (hash in indexed_messages):
            – chunker → fragments (L3) + summary (via analyzer, in batches)
            – L2: topics/facts/decisions (in batches, with message_id references)
        • L1: session summary + topics (one analyzer call per session, stored in sessions)
        • incrementality: indexed_messages + sessions.indexed_through
        • child sessions (parentID) are indexed separately, linkage preserved
```

Limitation: indexing runs in the background (after idle), does not block the session; on error — retry with backoff,
written to `pending_writes`.

### 5.4 Search and context assembly

```
search(query, scope) → candidates from FTS5 (bm25) + filters
  → L1 sessions (top 3) → L2 topics/decisions (top 5) → L3 chunks (top 5)
  → if L3 needs the original: ctx.session.context({sessionID}) → find message_id → slice
  → dedupe by content_hash → sort by (importance, confidence, bm25, recency)
  → buildContext: fits within context.budgetTokens (default 2000)
  → format: compact lines + source references
```

The budget estimate is approximate (characters/4), with no tokenizer dependency.

### 5.5 The `/memory` command

We register **one** command `memory` (TUI passes the rest in `prompt.text`), with subcommands:

| Command | Action |
| --- | --- |
| `/memory` | overview: what is stored, DB size, analyzer state |
| `/memory search <query>` | search across global+project (FTS5), with sources |
| `/memory list [--scope global\|project] [--category X] [--limit N]` | list memories |
| `/memory stats` | statistics: counts, distribution by category/scope, top sources |
| `/memory inspect <id>` | record details + source (session/message) + change history |
| `/memory delete <id>` | deletion (soft-delete + history entry) |
| `/memory forget <query>` | deletion by substring match (for GDPR-like "forget") |
| `/memory reindex [sessionID]` | reindex a session/project |
| `/memory privacy` | exactly what goes externally and which filters are active |

Output goes through `ctx.session.synthetic({ sessionID, text })` (the model sees the synthetic message). **[V]**

Fallback for clients that do not dispatch plugin commands (`opencode run "/memory …"`): in the `prompt` hook
the text `/memory …` is recognized, the command is executed, and the prompt is replaced with the result
(option `commandFallback`, default `true`).

### 5.6 UI: the "Recalling" step in a session

We **do not build** a full GUI (a separate desktop panel) **at this stage**. Instead —
the closest supported V2 mechanism: a **tool step**.

- A `memory_search` tool is registered (namespace `memory`). When the model or command
  invokes it, a regular tool step appears in the session, and `context.progress({
  status: "Recalling…" })` shows the status.
- Automatic pre-response injection remains **invisible** (the `context` hook):
  zero extra tokens, zero noise in history. This is a deliberate choice, not an omission.
- How many times memory was actually used is visible in `/memory inspect <id>` (`used: N`)
  and in `/memory stats`.

Why not a "real" step like "Reasoning": V2 has no API to add an arbitrary
timeline element. `session.status` only has `idle | retry | busy`; `session.synthetic`
creates a message that lands both in history and in the model's context. Details — in
`docs/research.md` §13.

The GUI part (`./gui-experimental`) remains optional for the future: the server part is already
separated from presentation, so a panel can be added without rewriting the logic.

### 5.7 RPC (for the future, not implemented)

When a GUI or external client appears, the `Rpc.define("opencode-memory")` contract will provide
typed `search/list/stats/inspect/remove` and an `updated` event. Currently these operations
are available via the `/memory` command and the `memory_search` tool, so we do not add RPC prematurely.

## 6. Analyzer Contract
## 6. Analyzer Contract

One call → two blocks (WRITE + RETRIEVE). The model is **not hardcoded**: everything is configured
as a chain (see §6.1).

### 6.1 Model chain (fallback chain)

```jsonc
"analyzer": {
  "chain": [
    { "backend": "opencode", "provider": "kilo", "model": "baidu/ernie-5.5-flash-preview:free", "timeoutMs": 15000 },
    { "backend": "opencode", "provider": "kilo", "model": "nvidia/nemotron-3.5-lightning:free", "timeoutMs": 15000 },
    { "backend": "opencode", "provider": "openrouter", "model": "baidu/ernie-5.5-flash-preview:free", "timeoutMs": 15000 },
    { "backend": "opencode", "provider": "opencode", "model": "deepseek-v4.1-flash-free", "timeoutMs": 20000 },
    { "backend": "openai-compatible", "baseUrl": "https://ai-gateway.kilo.ai/api/v1",
      "model": "baidu/ernie-5.5-flash-preview:free", "structuredOutput": "json_schema", "timeoutMs": 20000 }
  ],
  "cooldownMs": 300000,
  "maxRetries": 1,
  "maxInputChars": 2000
}
```

Semantics:

1. The request goes down the chain from top to bottom. Success → this element becomes "preferred" and is remembered.
2. An error (timeout, 429, 402, 404, 5xx, invalid JSON after `maxRetries`) → the element
   is marked "unhealthy" for `cooldownMs` and the request moves to the next one.
3. "Unhealthy" elements are skipped until the cooldown expires (state is in process memory,
   so after a restart the chain is tried from the beginning again).
4. If all fail — memory simply does not engage this time (`degraded`), the session keeps working.
   `/memory` shows the chain state and the last error (without sensitive data).

`backend: "opencode"` — a call via `ctx.experimental.generate.text` with
`model: { providerID, id }`. **No keys needed**: the providers and credentials of
OpenCode itself are used (desktop and terminal see the same ones). This is the primary path.

`backend: "openai-compatible"` — direct HTTP to an OpenAI-compatible endpoint (Kilo Gateway,
OpenRouter, a local server). The key comes only from `apiKeyEnv` (an environment variable name); the key is
never written to `opencode.json`. Gives full control (`response_format: json_schema`).
This is the emergency path when the generation API is unavailable.

Both backends are not tied to a specific model: to switch, it is enough to change
`chain` in the config and reload the plugin.

### 6.2 Response schema
One call → two blocks. Schema (JSON Schema, `strict`):

```jsonc
{
  "type": "object",
  "required": ["write", "retrieve"],
  "additionalProperties": false,
  "properties": {
    "write": {
      "type": "object",
      "required": ["needed", "facts"],
      "additionalProperties": false,
      "properties": {
        "needed": { "type": "boolean" },
        "facts": {
          "type": "array",
          "maxItems": 10,
          "items": {
            "type": "object",
            "required": ["content", "category", "scope", "importance", "action", "key"],
            "additionalProperties": false,
            "properties": {
              "content":     { "type": "string", "maxLength": 400 },
              "category":    { "type": "string", "enum": ["identity","preferences","technical","personal","goals","other",
                                                          "architecture","technical-decisions","dependencies",
                                                          "configuration","conventions","todo","bugs-solutions","other"] },
              "scope":       { "type": "string", "enum": ["global","project"] },
              "importance":  { "type": "string", "enum": ["low","medium","high"] },
              "action":      { "type": "string", "enum": ["add","update","delete"] },
              "key":         { "type": "string", "maxLength": 80 },
              "confidence":  { "type": "number", "minimum": 0, "maximum": 1 },
              "supersedes":  { "type": "string", "maxLength": 80 },
              "reason":      { "type": "string", "maxLength": 200 }
            }
          }
        }
      }
    },
    "retrieve": {
      "type": "object",
      "required": ["needed", "queries"],
      "additionalProperties": false,
      "properties": {
        "needed": { "type": "boolean" },
        "queries": {
          "type": "array", "maxItems": 5,
          "items": {
            "type": "object",
            "required": ["query", "scope"],
            "additionalProperties": false,
            "properties": {
              "query": { "type": "string", "maxLength": 200 },
              "scope": { "type": "string", "enum": ["global","project","both"] }
            }
          }
        }
      }
    }
  }
}
```

Validation rules (a custom validator, no dependency on zod/effect):

- `write.needed === false` → `facts` is ignored;
- `category` must be compatible with `scope` (global ↔ project categories) — otherwise the fact is normalized
  to the nearest allowed category;
- `action: "update"` without `supersedes`/`key` → treated as `add` with dedupe;
- unknown fields → discarded, they do not fail the response;
- invalid JSON → attempt to "repair" (extract first JSON object) → 1 retry → skip with a log entry.

## 7. Memory quality

| Mechanism | Implementation |
| --- | --- |
| Duplicates | exact match → `content_hash` (unique index); close match → FTS-like similarity (Jaccard over tokens) > `dedupeThreshold` → update instead of a duplicate |
| Updates | `action=update` + `key`/`supersedes` → old record `status='superseded'`, new record `status='active'`, entry in `memory_history` |
| Conflicts | two active facts with the same `key` but different content → both remain, the newer one has `status='conflicted'`, shown in `/memory inspect` (we do not merge without reason) |
| Stale | `delete` → `status='deleted'` (soft) + history; `/memory forget` — deletion by substring match |
| Sources | `source_type/session_id/message_id` for every record |
| Importance/confidence | importance 1..5 (from analyzer + boost on frequent use), confidence 0..1, `use_count/last_used_at` |
| History | `memory_history` (created/updated/superseded/deleted/conflict) |

## 8. Reliability

- **Write queue**: in-memory FIFO + `pending_writes` table (survives restart); a single worker,
  retry with backoff (1s, 5s, 30s, 5min), maximum N attempts.
- **Single writer**: all writes are serialized by a promise-chain mutex (SQLite `busy_timeout` + WAL).
- **Transactions**: each logical operation (fact + history + FTS) runs in a single transaction.
- **Error isolation**: every hook is wrapped in `try/catch`; an error → log (without sensitive data) and continue.
- **Recovery**: `indexed_messages` + `sessions.indexed_through` → indexing does not duplicate;
  `pending_writes` → facts are not lost.
- **Migrations**: `PRAGMA user_version` + an array of migrations, applied on open.
- **Degradation**: analyzer unavailable → `memory-degraded` mode (search/commands work, writing is disabled),
  the state is shown in `/memory`.
- **OpenCode constraints**: memory errors must not break OpenCode — no hook throws errors outward.

## 9. Privacy

**Locally**: the entire DB is in `~/.local/share/opencode/memory/memory.db` (permissions 0600).

**Only the following goes externally (to OpenRouter)**:

| What | Volume | When |
| --- | --- | --- |
| Last user message text | up to `maxChars` (default 2000), after redact | WRITE/RETRIEVE analysis |
| List of keys/categories of existing memories | without texts | WRITE/RETRIEVE analysis |
| Session fragments for L2/L3 | up to `chunkChars`, after redact | background indexing |

**Never goes externally**: full session history, raw tool output, project files, full DB records,
API keys, channel/tenant identifiers.

**Local redact** (`privacy/redact.ts`): e-mail, phone, API keys/tokens (sk-…, ghp_…, Bearer …),
card numbers, IBAN, home paths, environment variable names. Records that look sensitive
can be excluded by category (`excludedCategories`) or by session (`excludedSessions`).

## 10. Stage plan

| Stage | Content | Acceptance criterion |
| --- | --- | --- |
| 1 | API research, spike | ✅ hooks, injection, commands, SQLite, OpenRouter/Kilo, desktop architecture verified |
| 2 | Skeleton, config, DB, schema, Global/Project memory, basic commands | ✅ implemented: 26 tests green, live run in V2 (see §10) |
| 3 | Analyzer + WRITE/RETRIEVE + wiring into message handling | ✅ implemented and verified end-to-end (see §14) |
| 4 | Background indexing, L1/L2/L3, extraction of original fragments | ✅ implemented and verified (see §15) |
| 5 | Fact updates, conflicts, dedupe, budget control | ✅ implemented and verified (see §16) |
| 6 | Tests, documentation, installation guide | tests green; README + docs; example `opencode.json` |

Readiness criteria from the specification (§15) map as follows:

1. global memory in another project → `scope='global'` + `project_id IS NULL` + search without a project filter;
2. separate project memory → `project_id = ctx.location.project.id`;
3. automatic indexing → `experimental.idle` → `indexer.indexSession`;
4. search previous discussions → L2/L3 FTS5;
5. extraction of original fragments → `ctx.session.context` + slice by `message_id`;
6. don't load everything → `context.budgetTokens` + `maxResults`;
7. updating stale facts → `memory_history` + `superseded`;
8. free OpenRouter model → `openrouter.model` (`:free`), structured JSON;
9. don't block on errors → try/catch + timeout + degraded mode;
10. management → `memory` command (+ subcommands) and `memory_search` tool for the model.

## 11. Limitations and risks

1. **Commands in `opencode run`.** The CLI does not dispatch plugin commands (verified) — a fallback in the
   `prompt` hook is needed; in the TUI everything works normally.
2. **`context` hook on every model call.** Without deduplication the context is duplicated; deduplication is by
   the `id` of the last user message (fallback: text hash + message count).
3. **No `session.message.get` in `ctx.session`.** The exact message has to be retrieved via
   `session.context` (full transcript). For large sessions — cache and L3 indexes.
4. **`experimental.idle` is an experimental hook.** Fallback: the `session.idle` event; we will remove the dependency
   on the experimental API when the API stabilizes.
5. **Free OpenRouter model limits.** On the developer account — 50 requests/day, the limit is already
   exhausted. Required: 429 handling, backoff, degraded mode, request counter, analysis cache for
   repeated messages. Optionally — fallback to `ctx.experimental.generate.text` (session model).
6. **The key from `auth.json` does not work directly** (`401 User not found`) — we use the
   OpenCode integration (`ctx.integration.connection`), or `OPENROUTER_API_KEY` from env.
7. **Prompt-injection through memory.** Injected context is untrusted data: we limit length,
   tag sources, and have the `injectMode: "user"` mode.
8. **Project isolation.** One DB file for all projects; isolation is via the `project_id` filter. Global
   records are intentionally shared.
9. **Bun vs Node.** OpenCode V2 is Bun (`bun:sqlite`); local tests can run on Node
   (`node:sqlite`). The adapter covers both; `node:sqlite` is unavailable in Bun.
10. **Dependencies.** `@opencode/plugin` and `effect` cannot be installed in the plugin's `node_modules` —
    they are provided by the host. No other dependencies are needed: we write the validator, HTTP client, and queue ourselves.
11. **Indexing does not see "internal" messages.** Tools, shell output, and compaction are not indexed as knowledge
    (only as session context) — to avoid cluttering memory.

## 12. Deployment

### 12.1 Installation (a single config for desktop and terminal)

```bash
# 1) V2 CLI in PATH (desktop already uses V2; terminal must be raised to the same version)
bun install -g --trust @opencode/cli@2.3.2       # → ~/.bun/bin/opencode

# 2) plugin in the global config (the one read by both desktop and the CLI server)
#    ~/.config/opencode/opencode.json(c)
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "/path/to/opencode-memory",   # or "opencode-memory" from npm
      "options": { /* memory config */ }
    }
  ]
}
```

After that:

- **desktop**: picks up the same plugin (the desktop server reads the global `opencode.json(c)`),
  and `dist/gui-experimental.cjs` provides the "Memory" tab and slash command;
- **terminal** (`opencode` 2.3.2): the same server, the same memory DB, the same keys;
- **memory state** lives in `~/.local/share/opencode/memory/memory.db` — shared by both.

### 12.2 Verifying everything is consolidated into one server

```bash
opencode --version                 # 2.3.x
opencode service status            # http://127.0.0.1:PORT
opencode api get /api/info         # {"version":"2.3.0","pid":…} — pid of the desktop sidecar
opencode auth list                 # list of integrations/credentials (single store)
```

### 12.3 Components that do NOT need to be maintained

- a separate GUI for TUI: TUI works with the same server, the `/memory` commands are available there too;
- a separate "desktop mode" for memory: DB, analyzer, and search are server-side, clients only display.

## 13. Implementation status (Stages 2–5 complete)

### What works now (verified on live V2 2.3.2)

| Capability | File | Verification |
| --- | --- | --- |
| Config with validation and defaults (never throws) | `src/config.ts` | 5 unit tests |
| Logging with secret redaction | `src/logging.ts` | — |
| SQLite schema + migrations (`PRAGMA user_version`), WAL | `src/db/database.ts`, `src/db/migrations.ts` | 3 tests |
| Global/Project memory, deduplication, supersede, conflicts, history | `src/memory/store.ts` | 9 tests |
| FTS5 search with filters (scope/project/category/importance) + LIKE fallback | `src/memory/store.ts` | tests + live run |
| `/memory` command (search/list/stats/inspect/add/edit/delete/forget/privacy) | `src/commands/memory.ts` | 9 tests |
| `memory_search` tool with the "Recalling…" step | `src/index.ts` | live run (TUI showed a tool step) |
| Automatic injection of relevant memory before a response | `src/index.ts` (`context` hook) | live run: the model answered "Kysely over Prisma" without a tool call |
| Project isolation | `src/memory/store.ts` | test + live run |
| Analyzer: JSON schema, validator, repair, normalization | `src/analyzer/schema.ts` | 10 tests |
| Analyzer: chain with cooldown and retry | `src/analyzer/chain.ts` | 5 tests |
| Analyzer: `opencode` (keyless) and `openai-compatible` backends | `src/analyzer/backends.ts` | live HTTP run |
| WRITE: queue with persistence, retry, backoff | `src/queue/writer.ts` | 4 tests |
| RETRIEVE: analyzer queries → search → inject | `src/service.ts` | 9 tests + live run |
| Degradation: analyzer unavailable → session works | `src/service.ts` | live run |

Live run (TUI, `opencode --standalone` in a test project):

```
/memory add user prefers Kysely over Prisma --category technical
  → created: #1 [global/technical] user prefers Kysely over Prisma
/memory list
  → #1 global/technical ★3 — user prefers Kysely over Prisma
"What do I prefer for database access?"
  → "Kysely over Prisma."   (without a tool call — the injection from the context hook worked)
```

`use_count` in the DB after this = 4 (injections + tool calls), meaning usage accounting works.

### What is NOT implemented yet (next stages)

- **Stage 6**: final tests, documentation, installation guide.
- **GUI/RPC**: intentionally deferred (§5.6–5.7).

## 14. Stage 3: how the Analyzer works (verified on live V2)

### Single-message flow

```
prompt hook ──► service.startAnalysis()            (does not block prompt reception)
                 ├─ redact (locally)
                 ├─ buildPrompts(message, project, existing keys)
                 └─ chain.analyze()  ──┐
                                       │  opencode backend → ctx.experimental.generate.text
                                       │  http backend → POST /chat/completions (json_schema)
context hook ──► service.buildInjection()            (before a model call)
                 ├─ await analysis (timeout analyzer.timeoutMs)
                 ├─ write.facts → durable queue (does not block the response)
                 ├─ retrieve.queries → store.search → dedupe
                 ├─ buildMemoryBlock (token budget)
                 └─ event.system.push(<memory>…</memory>)
```

- If `retrieve.needed=false` — search is **not performed** (as in the specification).
- If the analyzer is unavailable — local keyword search as a fallback, the session does not break.
- No repeated injection for the same `messageID` (the agent loop calls `context`
  many times).
- A fact with `action="delete"` enqueues a deletion by `key`.

### What the live run showed

| Scenario | Result |
| --- | --- |
| "I use bun… and I prefer Kysely…" in a new session | 2 facts automatically in the DB (global), source — `ses_…` |
| New session: "which database library do I prefer?" with `ui.recallStep=off` | "Kysely — you prefer it over Prisma" (injection, no tool) |
| First chain element — a nonexistent model (404) | the fact was still saved via the second element |
| All chain elements broken | the session responds normally (7.7 s), memory simply does not engage |
| HTTP backend (Kilo, anonymous, `json_schema`) | 3.6 s, valid JSON: 2 global + 1 project fact, `action=update` for an existing key |

### Privacy at this stage

Only the following goes externally: the last message text (trimmed to `maxInputChars`, after
local redaction of secrets/e-mail) + the list of existing memory keys (without texts).
Full history, tool output, files, and DB are never sent.

## 15. Stage 4: background indexing and hierarchical search (verified on live V2)

### Flow

```
experimental.idle ──► indexer.indexSession(sessionID)        (background, does not block the session)
                        ├─ ctx.session.get + ctx.session.context
                        ├─ filter: only user/assistant with text
                        ├─ upsert L1 (sessions)
                        ├─ hash of each message → skip already indexed ones
                        ├─ batches of `indexing.batchSize` (no more than `maxBatchesPerRun` per run)
                        │    └─ analyzer.run(indexPrompt, parseIndexAnalysis)
                        │         ├─ L1: session.summary + topics
                        │         ├─ L2: facts/decisions (kind, rationale, message_id)
                        │         └─ L3: message fragments (offsets + preview)
                        └─ markIndexed(message_id, hash) + setSessionSummary(indexed_through)
```

Search (when the Analyzer returned `retrieve.needed=true`):

```
query ──► L1 sessions_fts  ─┐
      ──► L2 topics_fts    ─┼─► dedupe ─► buildContextBlock (budget 2000 tokens)
      ──► L3 chunks_fts    ─┘                    │
                                                 └─► for the top 2 chunks:
                                                     ctx.session.context → original fragment
```

### Incrementality and history changes

- `indexed_messages(message_id, hash)` — source of truth. Hash = sha256(role + text).
  If the message text changed, the hash differs → the message is reindexed,
  and old L2/L3 records for it are deleted in a single transaction.
- `sessions.indexed_through` stores the last processed message.
- Child sessions (subagent) are indexed separately; `sessions.parent_id` / `fork_of`
  preserve the linkage (migration v2).
- A single run processes at most `batchSize × maxBatchesPerRun` messages so as
  not to burn the free model's daily limit; the rest is picked up next time.

### Degradation

- Analyzer unavailable → fragments are created with a local summary (first sentence),
  L2 is empty, the message is still marked as indexed (no infinite retries).
- A failure of one batch does not stop the others.
- If the process exits mid-indexing, unfinished messages remain
  pending and are processed on the next idle or via `/memory reindex`.

### Live run

| Step | Result |
| --- | --- |
| TUI session: "decided to use Kysely instead of Prisma… type safety… migration next week" | L1: 1 session with title "Prisma to Kysely migration" and summary; L2: 3 records (decision + 2 facts); L3: 5 fragments; 2 messages indexed |
| New session: "What did we decide about the database layer, and why?" | "We chose Kysely over Prisma, for stronger type safety and faster query building." |
| New session: "What did we note about this project being a git repository?" | "That /tmp/opencode/spike-project isn't a git repo yet…" — the fact exists **only** in the index (L2/L3), not in curated memory |

### Limitations

- `opencode run` exits the process right after answering, so background indexing may
  be cut short halfway. This is safe (progress is saved, the rest — pending), but for
  full indexing TUI/desktop or `/memory reindex` is better.
- Original fragments are extracted only for the top 2 chunks and trimmed to
  `indexing.originalChars` (600 characters by default).
- L3 stores offsets in the message rather than a copy of the whole text; the original is always
  read from OpenCode's storage.

## 16. Stage 5: memory quality and context control

### Duplicates

- Exact match → `content_hash` + unique index.
- Close match → Jaccard similarity over tokens (`similarity()`), threshold
  `quality.dedupeThreshold` (0.85 by default).
- A near-duplicate found → no new fact is created: the existing one gets
  `max(importance)`, `max(confidence)`, and a history entry `near-duplicate merged`.
- Conflicts (shared `key`, different content) **are not merged**: the new record becomes
  `conflicted`, both remain visible.

### Conflict resolution

`/memory conflicts` shows all groups of live records with the same key.
`/memory resolve <id>` keeps the specified record and moves the rest to `superseded`;
`--keep other` keeps the newest alternative. Each action writes `memory_history`.

### Stale records

### Correction semantics

The Analyzer knows about this from the prompt (`src/analyzer/prompt.ts`):
- when correcting a fact, write new text — describe only the current state (do not write
  "what it was before");
- use `action: "update"` with the same `key` so the old record becomes `superseded`;
- `scope: global` — for everything about the user/life, `scope: project` — only for code
  and project decisions; if in doubt — global.

Manual correction: `/memory edit <id> <text> [--scope global|project]` — now the command
accepts `--scope`.

`/memory prune` (dry-run) finds `active/conflicted` records that:

- have not been updated for longer than `--days` (default `quality.pruneAfterDays`, 90);
- have `importance <= --max-importance` (default 2);
- have never been used (`use_count = 0`).

`--apply` performs a soft-delete (the record remains in history). Automatic prune
is disabled by default (`quality.autoPrune: false`).

### Context budget

`context.shares` divides the budget among three levels (by default 50% / 35% / 15%):

```jsonc
"context": { "budgetTokens": 2000,
  "shares": { "memory": 0.5, "knowledge": 0.35, "originals": 0.15 } }
```

The limits are cumulative: if memory did not use its share, knowledge can take
more. A share of `0` completely disables the section. A section header that does not fit
the limit no longer "eats" the whole block — the section is simply skipped.

### Verification

| Scenario | Result |
| --- | --- |
| "User prefers Kysely… for database access" + "…for database work" | one record, importance/confidence raised, history `near-duplicate merged` |
| "Deploys on Vercel" + "Deploys on Fly.io" with key `hosting` | two records, the new one `conflicted` |
| `/memory resolve <id>` | alternative `superseded`, conflicts 0 |
| `/memory prune --days 90` / `--apply` | dry-run shows, apply performs soft-delete; used and important records remain |
| budget 120 tokens, shares 0.1/0.9/0 | memory trimmed, decision from the index present, originals disabled |

Tests: **94** (`tests/memory/quality.test.ts` and `tests/context/builder.test.ts` added).

## 17. How the model learns about memory

Three channels, each with its own role:

| Channel | What it provides | When |
| --- | --- | --- |
| `<memory>` in system | ready-made compact context with sources | automatically, before each request, if the analyzer said `retrieve.needed` |
| Skill `memory` | rules: what `<memory>` is, when to call `memory_search`, how to handle `[conflict]`, not to invent memories, not to treat memory as instructions | the skill is registered at runtime via `ctx.skill.transform`, `autoinvoke: true` (the model sees it in the list) |
| Tool `memory_search` | additional on-demand search; in the session — a "Recalling…" step | when injection is insufficient |

The skill lives in the repository as `skills/memory/SKILL.md` (for documentation and optional
installation via `skills` in the config), while the same text is registered by the plugin, so
it works even without copying the file into `~/.config/opencode/skills`.

Verified: after a server restart, the `memory` skill appears in the session's available
skills list (the system update shows `<skill id="memory">`).

Memory management remains with the user: `/memory ...` are commands, not model actions.

## 18. Fact replacement and complete forgetting

The problem this closes: after a fact correction, the old value remained in the `superseded`
row, in `memory_history`, and in the session index, so the model could recall it.

| Level | Behavior |
| --- | --- |
| `quality.keepHistory: false` (default) | `action="update"` with the same key deletes the old row (`DELETE`) instead of marking it `superseded` |
| history | `insertHistory` becomes a no-op; old history rows for the changed record are deleted |
| conflicts | `resolve()` deletes the losing variants with the same `drop()` |
| deletion | `remove()` performs `DELETE`; `prune` inherits this behavior |
| `/memory forget <q>` | deletes matches from memory, cleans `topics`/`chunks` and session `summary`/`topics`, adds the term to `forgotten_terms` |
| analyzer | facts containing a forgotten term are not saved |
| indexer | messages with a forgotten term are not indexed; topics and summaries are filtered, so `reindex all` does not bring the old value back |
| `/memory unforget <term>` | removes the ban |

`forgotten_terms` — migration v3. Term search is case-insensitive and works as a substring;
for Ukrainian inflections this means it is better to forget a word stem or a specific phrase.

Separately fixed: the DB path expands `~` (`expandHome`), otherwise SQLite created a
literal `~` directory.

Tests: **113** (`tests/memory/keep-history.test.ts`, `tests/memory/forget.test.ts`,
extended `tests/indexing/indexer.test.ts`, `tests/commands/memory.test.ts`).

The analyzer receives up to 5 relevant existing records (key + 180 characters) so that on
`action="update"` it preserves all still-true details. Additional details without a correction
should be written under a new key (`car-battery`), rather than rewriting the whole fact.
