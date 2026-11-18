# opencode-memory

Плагін довгострокової пам'яті для **OpenCode V2** (`@opencode/plugin` 2.x).

Ідея: OpenCode запам'ятовує факти про користувача, проєкти та попередні обговорення **автоматично**,
і підвантажує в контекст лише те, що релевантне поточному запиту — не всю історію.

> Статус: Етап 1 (дослідження API + перевірка архітектури) завершено.
> Див. [`docs/research.md`](docs/research.md) та [`docs/architecture.md`](docs/architecture.md).

## Що вже підтверджено на живому V2

| Можливість | Статус |
| --- | --- |
| Хук `prompt` бачить нове повідомлення до генерації | ✅ перевірено |
| Хук `context` дозволяє додати пам'ять у system-контекст, і вона доходить до провайдера | ✅ перевірено |
| Хук `experimental.idle` — сигнал для фонової індексації | ✅ перевірено |
| `ctx.session.context()` дає історію сесії | ✅ перевірено |
| TUI викликає плагін-команду (`/memory …`) | ✅ перевірено |
| SQLite + FTS5 (Bun і Node) | ✅ перевірено |
| Ключ OpenRouter можна взяти з інтеграції OpenCode | ✅ перевірено |

## Розробка

```bash
npm install                # dev-залежності: @opencode/plugin, @opencode/cli (V2), typescript
bun run typecheck          # tsc --noEmit
bun test                   # юніт-тести
bun build src/index.ts --target=bun --outfile=/tmp/opencode/out.js   # перевірка збірки
```

## Локальний запуск у V2

```jsonc
// opencode.json у тестовому проєкті
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [{ "package": "/шлях/до/opencode-memory" }]
}
```

```bash
npx opencode run "hi" --standalone     # або: opencode (TUI)
```
