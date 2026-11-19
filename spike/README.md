# Спайк Етапу 1

Спайк-код (перевірка хуків, інжекту, команд, SQLite) замінено повноцінною реалізацією
під час Етапу 2. Оригінальний спайк збережено в історії git — коміт `d97c056`
(`src/index.ts` до Етапу 2).

## Що саме перевірялося

| Перевірка | Як |
| --- | --- |
| Плагін завантажується у V2 | `opencode run "hi" --standalone` + лог `loading plugin` |
| SQLite + FTS5 у Bun | запис/читання факту, `MATCH`-запит |
| Хук `prompt` бачить повідомлення | лог `sessionID`, `messageID`, текст |
| Хук `context` доходить до провайдера | тимчасовий `http.request` + перевірка `<memory>` у body |
| Дедуплікація інжекту | `messageID` з `prompt` == `id` останнього user-повідомлення в `context` |
| `experimental.idle` | лог завершення сесії |
| TUI викликає плагін-команду | tmux: `/memory search typescript` → `execute({ text: "search typescript" })` |
| Ключ OpenRouter з інтеграції | `ctx.integration.connection.active("openrouter")` → `resolve()` → `{ type, key }` |

## Як повторити зараз (Етап 2)

```bash
mkdir -p /tmp/spike-project && cd /tmp/spike-project
cat > opencode.json <<'EOF'
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [{
    "package": "/home/anton/p/opencode-memory",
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

Очікувано: команда створює запис у БД, а наступна відповідь згадує Kysely **без** виклику
tool — це працює автоматичний інжект із хука `context`.

## Важливі граблі

- Bun повідомляє про `await` у не-async callback як `"await" can only be used inside an
  "async" function` **під час збірки**, а не в `tsc`.
- `ctx.options` у спільному (десктопному) сервері може бути закешований з моменту старту;
  для чистих експериментів запускайте `--standalone`.
