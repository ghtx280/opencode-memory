# Stage 1 Spike

The spike code (verification of hooks, injection, commands, SQLite) was replaced by the full implementation
during Stage 2. The original spike is preserved in git history — commit `d97c056`
(`src/index.ts` before Stage 2).

## What exactly was verified

| Check | How |
| --- | --- |
| Plugin loads in V2 | `opencode run "hi" --standalone` + `loading plugin` log |
| SQLite + FTS5 in Bun | fact write/read, `MATCH` query |
| `prompt` hook sees the message | log of `sessionID`, `messageID`, text |
| `context` hook reaches the provider | temporary `http.request` + check for `<memory>` in the body |
| Inject deduplication | `messageID` from `prompt` == `id` of the last user message in `context` |
| `experimental.idle` | session completion log |
| TUI invokes a plugin command | tmux: `/memory search typescript` → `execute({ text: "search typescript" })` |
| OpenRouter key from the integration | `ctx.integration.connection.active("openrouter")` → `resolve()` → `{ type, key }` |

## How to reproduce now (Stage 2)

```bash
mkdir -p /tmp/spike-project && cd /tmp/spike-project
cat > opencode.json <<'EOF'
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [{
    "package": "/path/to/opencode-memory",
    "options": { "database": { "path": "/tmp/spike-project/memory.db" }, "logging": { "level": "debug" } }
  }],
  "model": "kilo/baidu/ernie-5.5-flash-preview:free"
}
EOF

opencode --standalone        # TUI
# /memory add user prefers Kysely over Prisma --category technical
# /memory list
# What do I prefer for database access?
```

Expected: the command creates a record in the DB, and the next answer mentions Kysely **without** a
tool call — the automatic injection from the `context` hook is working.

## Important gotchas

- Bun reports `await` in a non-async callback as `"await" can only be used inside an
  "async" function` **during build**, not in `tsc`.
- `ctx.options` in the shared (desktop) server may be cached from startup;
  for clean experiments run `--standalone`.
