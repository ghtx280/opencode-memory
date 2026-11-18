# OpenCode V2 — дослідження Plugin API (Етап 1)

Дата: 2026-11-18. Джерела: офіційна документація V2 (`opencode.ai/docs`), типи пакетів
`@opencode/plugin@2.3.2` / `@opencode/sdk@2.3.2` / `@opencode/schema@2.3.2` / `@opencode/client@2.3.2`,
OpenAPI (`opencode.ai/docs/openapi.json`) та **емпірична перевірка** на реальному V2-сервері
(`@opencode/cli@2.3.2`).

Кожен пункт має позначку:

- **[D]** — задокументовано (docs / типи);
- **[V]** — перевірено вживу на V2 (спайк-плагін, див. `spike/README.md`).

---

## 1. Яке саме V2

| Питання | Відповідь | Джерело |
| --- | --- | --- |
| Пакет серверної частини плагіна | `@opencode/plugin` (V2, latest `2.3.2`) | [D] npm |
| V1-плагіни | `@opencode-ai/plugin` (`1.3.17`) — інша API (`server()` + хуки V1) | [D] npm |
| CLI для V2 | `@opencode/cli@2.3.2` (`opencode v2.3.2`), встановлення: `npm i -g @opencode/cli` | [D] docs/intro |
| Встановлений у машині розробника `opencode` | `1.19.5` — це лінія **V1**, `@opencode-ai/plugin@1.3.17` | [V] `opencode --version` |
| Формат плагіна | `export default Plugin.define({ id, setup(ctx) })`, `setup` може повернути cleanup-функцію | [D][V] |

Висновок: ціль — **V2** (`@opencode/plugin` 2.x). Плагін не сумісний із встановленим V1-бінарником
(`1.19.5`) без окремої V2-інсталяції; у репозиторії V2-CLI встановлено як dev-залежність.

## 2. Контекст плагіна (`ctx`)

`ctx` — це майже клієнт OpenCode-сервера + plugin-only домени ([D] `plugin/dist/promise/plugin.d.ts`):

```
app, location, options,
agent, aisdk, command, credential, event, experimental{terminal,generate,artifact},
integration, mcp, model, permission, plugin, provider, reference, rpc,
session, shell, skill, storage, tool, vcs, websearch, worktree
```

Ключове для пам'яті:

- `ctx.location.directory`, `ctx.location.project.id` — ідентифікатор проєкту (scope проєктної пам'яті) **[V]**
- `ctx.options` — довільний об'єкт опцій плагіна з `opencode.json` (`plugins: [{ package, options }]`) **[D][V]**
- `ctx.storage` — сховище JSON, прив'язане до плагіна (для малих службових значень) **[D]**
- `ctx.event.subscribe({ types, signal })` — потік подій сервера **[D]**
- `ctx.session` — сесії, історія, промпти, хуки **[D][V]**

## 3. Хуки сесії — ядро системи

Реєстр: `plugin/dist/promise/session.d.ts` → `SessionHooks`.

| Хук | Коли | Що можна змінити | Статус |
| --- | --- | --- | --- |
| `prompt` | перед прийомом промпту в inbox | `prompt.text`, `prompt.files`, `metadata`, `delivery` | [D][V] |
| `context` | перед кожним викликом моделі в агентному циклі | `system[]`, `messages[]`, `options`, `tools` | [D][V] |
| `compaction` | перед компакцією | `result` (можна підмінити підсумок) | [D] |
| `generate` / `title` | транзиентні запити / генерація заголовка | те саме | [D] |
| `experimental.idle` | сесія завершила роботу (без pending-input) | — (сигнал для фонової індексації) | [D][V] |
| `fork` | після копіювання історії | — | [D] |
| `model.request`, `http.request`, `http.response` | HTTP-рівень до провайдера | headers/body | [D][V] |
| `retry` | рішення про повтор запиту | `decision` | [D] |

### 3.1 `prompt` — точка входу для WRITE/RETRIEVE **[V]**

```ts
await ctx.session.hook("prompt", async (event) => {
  event.sessionID   // readonly
  event.messageID   // readonly, id повідомлення
  event.prompt.text // readonly-сесія, але mutable-значення
  event.delivery    // "steer" | "queue"
})
```

Обмеження (документовані):
- хук **не** має типізованої можливості відхилити промпт;
- хук не запускається для synthetic/shell/compaction повідомлень і для `session.command`;
- хук запускається **один раз на прийом**, а не перед кожним викликом моделі;
- не всі клієнти передають через нього команду (`opencode run "/cmd ..."` надсилає сирий текст) **[V]**.

### 3.2 `context` — точка інжекції контексту **[V]**

```ts
await ctx.session.hook("context", async (event) => {
  event.system.push({ type: "text", text: "<memory>…</memory>" }) // потрапляє в body провайдера
  event.messages // масив повідомлень моделі; user-повідомлення має `id` = msg_…
})
```

Перевірено через хук `http.request`: інжектований system-part **реально потрапляє** у JSON-body
запиту до провайдера (OpenRouter/OpenAI-compatible). **[V]**

Важливо: `context` спрацьовує **на кожен виклик моделі** в агентному циклі (інструменти, продовження) — без
дедуплікації контекст буде дублюватись і з'їдати бюджет. **[V]**

### 3.3 `experimental.idle` — сигнал фонової індексації **[V]**

```ts
await ctx.session.hook("experimental.idle", (event) => {
  event.sessionID
  event.background // незавершені фонові задачі (shell/subagent/code mode)
})
```

Альтернатива (стабільніша, але загальніша): подія `session.idle` у `ctx.event.subscribe`.

## 4. Доступ до історії

- `ctx.session.context({ sessionID })` → `SessionMessageInfo[]` — усі повідомлення сесії
  (`user` з полем `text`, `assistant` з `content[]`, `synthetic`, `system`, `compaction` тощо). **[V]**
- `ctx.session.list({ directory, limit, cursor, parentID, project, ... })` → сторінки сесій + `cursor.next`. **[D]**
- `ctx.session.get({ sessionID })` → `SessionInfo` (`id`, `parentID`, `projectID`, `title`, `time`, `location`). **[D]**
- У `ctx.session` **немає** `message.get` (воно є в HTTP API: `GET /api/session/{id}/message/{messageID}`),
  тому окреме повідомлення доводиться діставати через `session.context` з фільтрацією. **[D]**
- Месages у `context`-хукі — це модельні повідомлення (`Message`), у них є `id` користувацького
  повідомлення (`msg_…`) — придатно для дедуплікації інжекції. **[V]**
- `messageID` у хуку `prompt` **дорівнює** `id` останнього user-повідомлення в хуку `context`
  (перевірено: `msg_1f093ffff001NkSf08zkPGZgPA` в обох) → дедуплікація інжекції робиться без
  додаткового стану. **[V]**

## 5. Команди

- Реєстрація: `ctx.command.transform((editor) => editor.add({ name, description, execute }))`. **[D][V]**
- `execute({ sessionID, prompt, delivery })`; `prompt.text` — аргументи після імені команди. **[V]**
- TUI **диспатчить** плагін-команди: введення `/memory search typescript` викликало
  `execute` з `prompt.text === "search typescript"`. **[V]**
- `opencode run "/memory search typescript"` **не** диспатчить плагін-команду — CLI надсилає сирий текст,
  і його обробляє вже модель. **[V]**
- Вкладені імена (`"memory search"`) реєстр приймає, але TUI розбиває команду за першим пробілом і
  викликає команду `"memory"`. **[V]** → підкоманди парсимо вручну з `prompt.text`.
- Вивід команди: `ctx.session.synthetic({ sessionID, text })` — синтетичне повідомлення, яке бачить модель. **[V]**
- Єдиний «офіційний» HTTP-шлях запуску — `POST /api/session/{sessionID}/command` («Execute a slash command
  callback immediately»). **[D]**

## 6. SQLite і рантайм

- V2-сервер працює під **Bun 1.4.4** (`node` 26.3.0 у режимі сумісності) — перевірено в логах спайка. **[V]**
- `node:sqlite` у Bun **не доступний** (`Could not resolve "node:sqlite"`), `bun:sqlite` — працює. **[V]**
  У Node 24 `node:sqlite` працює. **[V]** → потрібен тонкий адаптер (вже є `src/db/sqlite.ts`).
- FTS5 доступно в обох рушіях (SQLite 3.51.2). **[V]**

## 7. OpenRouter

- API: `POST https://openrouter.ai/api/v1/chat/completions`, `Authorization: Bearer <key>`.
- Ключ у `~/.local/share/opencode/auth.json` (`openrouter`) **не працює** напряму: `401 {"error":{"message":"User not found."}}`. **[V]**
- Працюючий ключ OpenCode зберігає як «інтеграцію»: `ctx.integration.connection.active("openrouter")`
  → `ctx.integration.connection.resolve(connection)` → `{ type, key }`. **[V]** (Запит із цією
  відповіддю автентифікується; сервер відповів 429, а не 401.)
- Безкоштовні моделі: 14 slug-ів із суфіксом `:free` (наприклад `baidu/ernie-5.5-flash-preview:free`,
  `google/gemma-4-26b-a4b-it:free`, `nvidia/nemotron-3.5-lightning:free`). **[V]**
- Ліміт безкоштовних моделей на акаунті розробника: **50 запитів/день**, зараз вичерпано (429
  `free-models-per-day`). **[V]** → обов'язкова обробка 429 + режим «без пам'яті».
- Структурований вивід: `response_format: { type: "json_schema", json_schema: { name, strict, schema } }`
  (OpenRouter підтримує `json_schema`/`json_object`); потрібен фолбек на `json_object` + власний валідатор.

## 8. Події

`ctx.event.subscribe({ types })` — типізований потік. Релевантні типи (з `@opencode/schema`):
`session.created`, `session.updated`, `session.idle`, `session.deleted`, `session.forked`,
`session.message.updated`, `session.message.content.updated`, `session.execution.*`, `project.updated`,
`config.updated`, `plugin.updated`, `location.shutdown`. **[D]**

## 9. Обмеження щодо залежностей

- Хост надає плагіну лише `effect` і `@opencode/plugin`; власні копії цих пакуватків у
  `node_modules` плагіна заборонені (Bun-фільтр кидає помилку). `@opencode/plugin` у dev-залежностях
  працює коректно — хост підміняє резолв. **[V]**
- Інші залежності (наприклад `zod`) дозволені.

## 10. Перевірений прототип (spike)

`src/index.ts` + `src/db/sqlite.ts` — мінімальний плагін, який:

1. відкриває SQLite (FTS5) і пише факт;
2. у хуку `prompt` логує текст промпту;
3. у хуку `context` додає `<memory>` у system і **доводить** через `http.request`, що інжект потрапляє в body;
4. у хуку `experimental.idle` логує завершення сесії;
5. реєструє команду `memory` і показує, що TUI її викликає.

Команда перевірки:

```bash
bun build src/index.ts --target=bun --outfile=/tmp/opencode/out.js   # ловить синтаксичні помилки
cd /tmp/opencode/spike-project && opencode run "hi" --standalone
```
