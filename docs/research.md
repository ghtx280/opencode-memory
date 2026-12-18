# OpenCode V2 — Plugin API research (Stage 1)

Date: 2026-11-18. Sources: official V2 documentation (`opencode.ai/docs`), package types
`@opencode/plugin@2.3.2` / `@opencode/sdk@2.3.2` / `@opencode/schema@2.3.2` / `@opencode/client@2.3.2`,
OpenAPI (`opencode.ai/docs/openapi.json`) and **empirical verification** on a real V2 server
(`@opencode/cli@2.3.2`).

Each item has a marker:

- **[D]** — documented (docs / types);
- **[V]** — verified live on V2 (spike plugin, see `spike/README.md`).

---

## 1. Which V2 exactly

| Question | Answer | Source |
| --- | --- | --- |
| Plugin server-part package | `@opencode/plugin` (V2, latest `2.3.2`) | [D] npm |
| V1 plugins | `@opencode-ai/plugin` (`1.3.17`) — a different API (`server()` + V1 hooks) | [D] npm |
| CLI for V2 | `@opencode/cli@2.3.2` (`opencode v2.3.2`), install: `npm i -g @opencode/cli` | [D] docs/intro |
| `opencode` installed on the developer's machine | `1.19.5` — this is the **V1** line, `@opencode-ai/plugin@1.3.17` | [V] `opencode --version` |
| Plugin format | `export default Plugin.define({ id, setup(ctx) })`, `setup` may return a cleanup function | [D][V] |

Conclusion: the target is **V2** (`@opencode/plugin` 2.x). The plugin is not compatible with the installed V1 binary
(`1.19.5`) without a separate V2 installation; in the repository the V2 CLI is installed as a dev dependency.

## 2. Plugin context (`ctx`)

`ctx` is almost an OpenCode server client + plugin-only domains ([D] `plugin/dist/promise/plugin.d.ts`):

```
app, location, options,
agent, aisdk, command, credential, event, experimental{terminal,generate,artifact},
integration, mcp, model, permission, plugin, provider, reference, rpc,
session, shell, skill, storage, tool, vcs, websearch, worktree
```

Key points for memory:

- `ctx.location.directory`, `ctx.location.project.id` — project identifier (project memory scope) **[V]**
- `ctx.options` — arbitrary plugin options object from `opencode.json` (`plugins: [{ package, options }]`) **[D][V]**
- `ctx.storage` — plugin-scoped JSON storage (for small service values) **[D]**
- `ctx.event.subscribe({ types, signal })` — server event stream **[D]**
- `ctx.session` — sessions, history, prompts, hooks **[D][V]**

## 3. Session hooks — the core of the system

Registry: `plugin/dist/promise/session.d.ts` → `SessionHooks`.

| Hook | When | What can be changed | Status |
| --- | --- | --- | --- |
| `prompt` | before the prompt is accepted into the inbox | `prompt.text`, `prompt.files`, `metadata`, `delivery` | [D][V] |
| `context` | before each model call in the agent loop | `system[]`, `messages[]`, `options`, `tools` | [D][V] |
| `compaction` | before compaction | `result` (the summary can be replaced) | [D] |
| `generate` / `title` | transient requests / title generation | the same | [D] |
| `experimental.idle` | the session finished its work (no pending input) | — (signal for background indexing) | [D][V] |
| `fork` | after history is copied | — | [D] |
| `model.request`, `http.request`, `http.response` | HTTP level to the provider | headers/body | [D][V] |
| `retry` | retry decision for a request | `decision` | [D] |

### 3.1 `prompt` — the entry point for WRITE/RETRIEVE **[V]**

```ts
await ctx.session.hook("prompt", async (event) => {
  event.sessionID   // readonly
  event.messageID   // readonly, message id
  event.prompt.text // readonly session, but mutable value
  event.delivery    // "steer" | "queue"
})
```

Limitations (documented):
- the hook does **not** have a typed way to reject the prompt;
- the hook does not run for synthetic/shell/compaction messages or for `session.command`;
- the hook runs **once per receipt**, not before every model call;
- not all clients pass a command through it (`opencode run "/cmd ..."` sends raw text) **[V]**.

### 3.2 `context` — the context injection point **[V]**

```ts
await ctx.session.hook("context", async (event) => {
  event.system.push({ type: "text", text: "<memory>…</memory>" }) // lands in the provider body
  event.messages // array of model messages; a user message has `id` = msg_…
})
```

Verified via the `http.request` hook: the injected system part **really does land** in the JSON body
of the request to the provider (OpenRouter/OpenAI-compatible). **[V]**

Important: `context` fires **on every model call** in the agent loop (tools, continuations) — without
deduplication the context will be duplicated and eat the budget. **[V]**

### 3.3 `experimental.idle` — background indexing signal **[V]**

```ts
await ctx.session.hook("experimental.idle", (event) => {
  event.sessionID
  event.background // unfinished background tasks (shell/subagent/code mode)
})
```

Alternative (more stable, but more general): the `session.idle` event in `ctx.event.subscribe`.

## 4. Access to history

- `ctx.session.context({ sessionID })` → `SessionMessageInfo[]` — all session messages
  (`user` with a `text` field, `assistant` with `content[]`, `synthetic`, `system`, `compaction`, etc.). **[V]**
- `ctx.session.list({ directory, limit, cursor, parentID, project, ... })` → session pages + `cursor.next`. **[D]**
- `ctx.session.get({ sessionID })` → `SessionInfo` (`id`, `parentID`, `projectID`, `title`, `time`, `location`). **[D]**
- `ctx.session` has **no** `message.get` (it exists in the HTTP API: `GET /api/session/{id}/message/{messageID}`),
  so a single message has to be retrieved via `session.context` with filtering. **[D]**
- Messages in the `context` hook are model messages (`Message`); they have the `id` of the user
  message (`msg_…`) — suitable for inject deduplication. **[V]**
- `messageID` in the `prompt` hook **equals** the `id` of the last user message in the `context` hook
  (verified: `msg_1f093ffff001NkSf08zkPGZgPA` in both) → inject deduplication is done without
  additional state. **[V]**

## 5. Commands

- Registration: `ctx.command.transform((editor) => editor.add({ name, description, execute }))`. **[D][V]**
- `execute({ sessionID, prompt, delivery })`; `prompt.text` — arguments after the command name. **[V]**
- TUI **does dispatch** plugin commands: typing `/memory search typescript` called
  `execute` with `prompt.text === "search typescript"`. **[V]**
- `opencode run "/memory search typescript"` **does not** dispatch the plugin command — the CLI sends raw text,
  and the model handles it. **[V]**
- Nested names (`"memory search"`) are accepted by the registry, but TUI splits the command at the first space and
  calls the `"memory"` command. **[V]** → subcommands are parsed manually from `prompt.text`.
- Command output: `ctx.session.synthetic({ sessionID, text })` — a synthetic message that the model sees. **[V]**
- The only "official" HTTP way to run one is `POST /api/session/{sessionID}/command` ("Execute a slash command
  callback immediately"). **[D]**

## 6. SQLite and runtime

- The V2 server runs on **Bun 1.4.4** (`node` 26.3.0 in compatibility mode) — verified in the spike logs. **[V]**
- `node:sqlite` is **not available** in Bun (`Could not resolve "node:sqlite"`), `bun:sqlite` works. **[V]**
  In Node 24 `node:sqlite` works. **[V]** → a thin adapter is needed (already exists at `src/db/sqlite.ts`).
- FTS5 is available in both engines (SQLite 3.51.2). **[V]**

## 7. OpenRouter

- API: `POST https://openrouter.ai/api/v1/chat/completions`, `Authorization: Bearer <key>`.
- The key in `~/.local/share/opencode/auth.json` (`openrouter`) **does not work** directly: `401 {"error":{"message":"User not found."}}`. **[V]**
- OpenCode stores a working key as an "integration": `ctx.integration.connection.active("openrouter")`
  → `ctx.integration.connection.resolve(connection)` → `{ type, key }`. **[V]** (A request with this
  response authenticates; the server replied 429, not 401.)
- Free models: 14 slugs with the `:free` suffix (for example `baidu/ernie-5.5-flash-preview:free`,
  `google/gemma-4-26b-a4b-it:free`, `nvidia/nemotron-3.5-lightning:free`). **[V]**
- The free-model limit on the developer's account: **50 requests/day**, currently exhausted (429
  `free-models-per-day`). **[V]** → 429 handling + a "no memory" mode are mandatory.
- Structured output: `response_format: { type: "json_schema", json_schema: { name, strict, schema } }`
  (OpenRouter supports `json_schema`/`json_object`); a fallback to `json_object` + a custom validator is needed.

## 8. Events

`ctx.event.subscribe({ types })` — a typed stream. Relevant types (from `@opencode/schema`):
`session.created`, `session.updated`, `session.idle`, `session.deleted`, `session.forked`,
`session.message.updated`, `session.message.content.updated`, `session.execution.*`, `project.updated`,
`config.updated`, `plugin.updated`, `location.shutdown`. **[D]**

## 9. Dependency constraints

- The host provides the plugin with only `effect` and `@opencode/plugin`; own copies of these packages in the
  plugin's `node_modules` are forbidden (the Bun filter throws an error). `@opencode/plugin` in dev dependencies
  works correctly — the host overrides resolution. **[V]**
- Other dependencies (for example `zod`) are allowed.

## 10. Verified prototype (spike)

`src/index.ts` + `src/db/sqlite.ts` — a minimal plugin that:

1. opens SQLite (FTS5) and writes a fact;
2. in the `prompt` hook logs the prompt text;
3. in the `context` hook adds `<memory>` to system and **proves** via `http.request` that the inject lands in the body;
4. in the `experimental.idle` hook logs session completion;
5. registers the `memory` command and shows that TUI invokes it.

Verification command:

```bash
bun build src/index.ts --target=bun --outfile=/tmp/opencode/out.js   # catches syntax errors
cd /tmp/opencode/spike-project && opencode run "hi" --standalone
```

---

## 11. Desktop, TUI, and "two servers" — what actually happens

Verified on the developer's machine (Fedora 43, OpenCode Desktop 2.3.0 + OpenCode CLI).

### 11.1 Processes **[V]**

```
/opt/OpenCode/ai.opencode                                   ← Electron app (main/renderer)
$HOME/.config/ai.opencode.desktop/cli/2.3.0-x64/opencode-cli serve --service
                                                            ← PID 1321585, listens on 127.0.0.1:49374
$HOME/.opencode/bin/opencode                                ← CLI 1.19.5 (V1 line), a separate program
```

The desktop is an Electron app that **starts its own CLI itself** (`opencode-cli serve --service`)
as a private "sidecar". Service registration — `~/.config/opencode/service.json` (password + route).

### 11.2 Shared resources **[V]**

The desktop sidecar and the CLI **use the same state**:

| Resource | Path | Shared? |
| --- | --- | --- |
| Sessions/credentials DB | `~/.local/share/opencode/opencode.db` | ✅ (open fd of the sidecar) |
| Server log | `~/.local/share/opencode/log/opencode.log` | ✅ |
| Global config | `~/.config/opencode/opencode.json(c)` | ✅ |
| Legacy auth | `~/.local/share/opencode/auth.json` | ✅ (but this is the V1 store) |
| V2 credential store | credentials table in `opencode.db` | ✅ |

### 11.3 "Two servers" — where the confusion comes from **[V]**

In fact there is **one** server: the desktop sidecar is the same background service that the CLI connects to.

```bash
$ opencode service status          # V2 CLI
http://127.0.0.1:49374

$ opencode api get /api/info
{"version":"2.3.0","pid":1321585, ...}   # pid 1321585 = opencode-cli from the desktop
```

The confusion is caused by the **old CLI in the terminal**: `~/.opencode/bin/opencode` is version **1.19.5 (V1)**,
a completely different program (no `service`/`api` commands, plugins via `@opencode-ai/plugin@1.x`,
legacy `auth.json`). It does not know about the V2 service registration, so it starts its own V1 server
with its own set of keys — hence "the keys are unreachable".

**Fix (done 2026-11-18):**

```bash
bun install -g --trust @opencode/cli@2.3.2     # → ~/.bun/bin/opencode (2.3.2)
```

`~/.bun/bin` is in PATH **before** `~/.opencode/bin`, so now:

```bash
$ which opencode      → $HOME/.bun/bin/opencode
$ opencode --version  → opencode v2.3.2
$ opencode service status → http://127.0.0.1:49374   (same as in the desktop)
```

The old V1 binary is kept as a fallback (`~/.opencode/bin/opencode`); it can be removed separately.

### 11.4 Keys **[V]**

- V2 stores credentials in `opencode.db` (integrations). The active OpenRouter connection
  is readable by any server via
  `ctx.integration.connection.active("openrouter")` → `resolve(connection)` → `{ type, key }`.
- The legacy `auth.json` contains an **outdated** key (`sk-or-v1-…`) that yields
  `401 {"error":{"message":"User not found."}}`. This is not an access problem, just a duplicate.
  Cleanup: `opencode auth list` → `opencode auth logout openrouter` (if desired).

### 11.5 How the plugin gets into the desktop **[D]**

- The desktop loads plugin GUI parts **from its server**, and the server reads plugins from
  `opencode.json(c)` (global and project). TUI reads its TUI parts from `cli.json`.
- Therefore: the **server part** of the plugin, listed in the global `~/.config/opencode/opencode.json(c)`,
  works in both the desktop and the terminal — because it is the same server.
- The **GUI part** (`./gui-experimental`) is only needed for native UI in the desktop.

### 11.6 GUI part capabilities (desktop) **[D]**

- `Panel` — a tab in the session sidebar (memory list/search, statistics, deletion).
- `Command` — a command in the palette + slash command (`slash: { name, arguments: true }`).
- `Settings` — plugin settings page; `MenuItem` (`session.panel`, `server.add`, `server.row`).
- `Store.global` / `Store.session` — state persisted in the app's DB.
- `main(ctx)` — code in the Electron main process (Node built-in modules, `electron`).
- GUI ↔ server communication: the package's RPC part (`./rpc`, `Rpc.define`) + `ctx.client.rpc(Memory)`.
- GUI build: necessarily **a single CommonJS file** (`dist/gui-experimental.cjs`), vite preset
  `@opencode/plugin/gui/vite`; dev dependencies: `vite`, `vite-plugin-solid`, `solid-js`.

```ts
// vite.config.ts
import { defineConfig } from "vite"
import { gui } from "@opencode/plugin/gui/vite"
export default defineConfig({ plugins: [gui()] })   // entry src/gui.tsx → dist/gui-experimental.cjs
```

---

## 12. Free models: exact limits (verified 2026-11-19)

### 12.1 OpenRouter **[V]**

Official table (`openrouter.ai/docs/api_reference/limits`) and `GET /api/v1/key`:

| Credits purchased (lifetime) | Requests/min | Requests/day |
| --- | --- | --- |
| < 10 | 20 | **50** |
| ≥ 10 | 20 | **1000** |

Developer account state (request to `/api/v1/key`):

```json
{ "is_free_tier": false, "usage": 4.21,
  "free_model_daily_requests": { "used": 0, "limit": 50, "remaining": 50 } }
```

That is, 50/day is not an error but the current tier; the limit resets daily (UTC). The message
`429 free-models-per-day` recommends adding credits to unlock 1000/day. The key from `auth.json`
is outdated (`401 User not found`); the working one is the `openrouter` integration in `opencode.db`.

### 12.2 Kilo Gateway **[V]**

- Base URL: `https://ai-gateway.kilo.ai/api/v1` (OpenAI-compatible).
- Free models — with the `:free` suffix; **anonymous access is allowed specifically for them**.
- Limit: **200 requests/hour per IP** (both anonymous and authenticated) ≈ 4800/day.
- The gateway catalog has 473 models, of which **11 are free**, including:
  `baidu/ernie-5.5-flash-preview:free`, `nvidia/nemotron-3.5-lightning:free`,
  `nvidia/nemotron-3.5-ultra-550b-a55b:free`, `cohere/north-mini-code:free`, `particle-ai/particle-1:free` and others.
- Verified with a real request: `POST /chat/completions` without a key, model
  `baidu/ernie-5.5-flash-preview:free`, `response_format: json_schema` → **200 OK, 3.7 s, valid JSON**.
- OpenCode already has the `kilo` provider with these models (`opencode models | grep '^kilo/.*:free'`).

### 12.3 OpenCode Console (provider `opencode`) **[V]**

The catalog has 48 models, including free ones: `deepseek-v4.1-flash-free`, `big-pickle`,
`flint-40b-free`, `iceman-free`, `longcat-2.5-free`, `mimo-v2.6-flash-free`,
`nemotron-3.5-lightning-free`, `tidepool-alpha-free` and others. Some have their own daily limits
(for example LongCat 2.5 Free — 100/day); the overall Console limit is not published as a number.
The provider is already authenticated for the user.

### 12.4 Conclusion for the Analyzer

The cheapest and most reliable path is **not to keep any keys in the plugin at all**: call
`ctx.experimental.generate.text({ model: { providerID, id }, prompt })`, which uses
OpenCode's own providers and credentials.

Verified on the live server:

| Model | Result |
| --- | --- |
| `kilo/baidu/ernie-5.5-flash-preview:free` | 200, 1.36 s |
| `kilo/nvidia/nemotron-3.5-lightning:free` | 200, 1.41 s |
| `opencode/deepseek-v4.1-flash-free` | 502 (upstream) — exactly the kind of case the chain should cover |
| `kilo/does/not-exist:free` | 404 `ModelNotFoundError` (a typed error) |

Limitation of `experimental.generate.text`: only `prompt` + `model`, without a system message,
`response_format`, temperature, or `max_tokens`. Therefore instructions and the JSON schema are embedded in
the prompt itself, and the response is validated locally.

## 13. "A step in the session" (Recalling) — what is actually available

Verified V2 types and behavior:

| Approach | What it provides | Limitation |
| --- | --- | --- |
| `event.system.push(...)` in the `context` hook | memory reaches the model | **invisible** in the UI |
| `ctx.session.synthetic({ text })` | a visible message in the session | lands in history and in the model's context |
| `session.status` | only `idle / retry / busy` | cannot set custom text |
| `ctx.session.background` | moves active tool calls to the background | not a UI step |
| **tool** (`ctx.tool.transform`) | a regular tool step in the session, with `progress` | invoked by the model (or a command), not by an automatic hook |

Conclusion: there is no API for an arbitrary "thought step". The closest supported equivalent is a
**tool**: the plugin registers `memory_search`, which during execution shows
`progress: { status: "Recalling…" }` and returns the found memories. Automatic preloading
remains invisible (this is the best UX and zero extra tokens), while the fact that memory was used
is visible in the model's answer and in `/memory` (the `use_count` counter).
