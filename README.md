# opencode-memory

Плагін довгострокової пам'яті для **OpenCode V2** (`@opencode/plugin` 2.x).
Цільова платформа — **OpenCode Desktop**, але серверна частина працює і в терміналі (TUI/CLI),
бо десктоп і CLI використовують **один і той самий сервер** OpenCode.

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
| TUI **і десктоп** викликають плагін-команду (`/memory …`) | ✅ перевірено (TUI) |
| SQLite + FTS5 (Bun і Node) | ✅ перевірено |
| Ключ OpenRouter можна взяти з інтеграції OpenCode (без копіювання в БД) | ✅ перевірено |
| Десктоп і CLI — це один сервер, одна БД, один конфіг, одні ключі | ✅ перевірено |

## Десктоп і термінал — як звести до одного

Коротко: окремих «двох OpenCode» немає. Десктоп запускає власний CLI
(`~/.config/ai.opencode.desktop/cli/<ver>/opencode-cli serve --service`) і реєструє його як
**спільний фоновий сервіс**; CLI підключається до нього. Розбіжність виникала через старий
CLI **1.19.5 (лінія V1)** у `~/.opencode/bin/opencode` — це інша програма з іншим API.

```bash
bun install -g --trust @opencode/cli@2.3.2     # → ~/.bun/bin/opencode (2.3.2), має вищий пріоритет у PATH

opencode --version            # opencode v2.3.2
opencode service status       # http://127.0.0.1:<port> — той самий сервер, що й у десктопі
opencode api get /api/info    # {"version":"2.3.0","pid":…} — pid десктопного sidecar'а
```

Спільні ресурси: `~/.config/opencode/opencode.json(c)` (конфіг і плагіни),
`~/.local/share/opencode/opencode.db` (сесії та кредіали), `~/.local/share/opencode/log/opencode.log`.

## Встановлення плагіна

```jsonc
// ~/.config/opencode/opencode.json(c) — саме цей файл читає і десктоп, і сервер CLI
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "/шлях/до/opencode-memory",
      "options": {
        "openrouter": { "model": "baidu/ernie-5.5-flash-preview:free" }
      }
    }
  ]
}
```

Десктоп підхопить плагін автоматично (його сервер читає той самий глобальний конфіг);
`dist/gui-experimental.cjs` додає вкладку «Memory» у бічній панелі та слэш-команду `/memory`.

## Розробка

```bash
npm install                # dev-залежності: @opencode/plugin, @opencode/cli (V2), typescript
npm run check              # typecheck + збірка + тести
bun test                   # юніт-тести
```

## Локальний запуск у V2

```bash
mkdir -p /tmp/spike-project && cd /tmp/spike-project
cat > opencode.json <<'EOF'
{ "$schema": "https://opencode.ai/config.json",
  "plugins": [{ "package": "/шлях/до/opencode-memory" }] }
EOF

opencode run "hi" --standalone     # або: opencode (TUI), або десктоп
```

Деталі перевірки — [`spike/README.md`](spike/README.md).
