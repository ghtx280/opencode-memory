# Спайк Етапу 1 — як відтворити перевірку

Спайк — це `src/index.ts` (серверна частина плагіна) + `src/db/sqlite.ts` (адаптер SQLite).

## 1. Збірка (ловить синтаксичні/бандл-помилки)

```bash
bun build src/index.ts --target=bun --outfile=/tmp/opencode/out.js
```

> Помилка `await` поза async-функцією в хуку — саме так Bun повідомляє про проблему зі
> `ctx.session.hook("context", async (event) => ...)`. Синтаксис перевіряється саме збіркою,
> а не `tsc` (tsc не ловить `await` у не-async callback, якщо тип хука допускає `void`).

## 2. Запуск у V2

```bash
# тестовий проєкт
mkdir -p /tmp/opencode/spike-project
cat > /tmp/opencode/spike-project/opencode.json <<'EOF'
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [{ "package": "<шлях>/opencode-memory" }]
}
EOF

cd /tmp/opencode/spike-project
<шлях>/opencode-memory/node_modules/.bin/opencode run "hi" --standalone
cat /tmp/opencode/spike.log
```

Очікуваний лог:

```
setup {"runtime":"bun","app":"2.3.2","directory":"…","project":"…"}
setup done
prompt {"sessionID":"ses_…","messageID":"msg_…","text":"hi"}
context {"sessionID":"ses_…","system":4,"messages":1,"lastUserMessageID":"msg_…"}
idle {"sessionID":"ses_…","background":0}
cleanup
```

## 3. Перевірка інжекту (що пам'ять реально доходить до моделі)

Тимчасово додати хук `http.request`:

```ts
await ctx.session.hook("http.request", async (event) => {
  const body = await event.request.clone().text()
  console.log(body.includes("<memory>")) // true для kind === "primary"
})
```

Перевірено: у body запиту до провайдера присутній інжектований system-блок.

## 4. Перевірка команди (TUI)

```bash
tmux new-session -d -s spike "cd /tmp/opencode/spike-project && opencode --standalone"
tmux send-keys -t spike "/memory search typescript"
tmux send-keys -t spike Enter
```

Очікувано в лозі: `command.memory {"sessionID":"ses_…","text":"search typescript"}` —
тобто TUI викликає плагін-команду і передає аргументи в `prompt.text`.
