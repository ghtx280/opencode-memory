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

---

## 11. Десктоп, TUI і «два сервери» — що фактично відбувається

Перевірено на машині розробника (Fedora 43, OpenCode Desktop 2.3.0 + OpenCode CLI).

### 11.1 Процеси **[V]**

```
/opt/OpenCode/ai.opencode                                   ← Electron- застосунок (main/renderer)
/home/anton/.config/ai.opencode.desktop/cli/2.3.0-x64/opencode-cli serve --service
                                                            ← PID 1321585, слухає 127.0.0.1:49374
/home/anton/.opencode/bin/opencode                          ← CLI 1.19.5 (лінія V1), окрема програма
```

Десктоп — це Electron-застосунок, який **сам запускає власний CLI** (`opencode-cli serve --service`)
як приватний «sidecar». Реєстрація сервісу — `~/.config/opencode/service.json` (пароль + маршрут).

### 11.2 Спільні ресурси **[V]**

Десктопний sidecar і CLI **використовують той самий стан**:

| Ресурс | Шлях | Спільний? |
| --- | --- | --- |
| База сесій/кредів | `~/.local/share/opencode/opencode.db` | ✅ (відкритий fd sidecar'а) |
| Лог сервера | `~/.local/share/opencode/log/opencode.log` | ✅ |
| Глобальний конфіг | `~/.config/opencode/opencode.json(c)` | ✅ |
| Legacy auth | `~/.local/share/opencode/auth.json` | ✅ (але це V1-сховище) |
| Кредіал-сток V2 | таблиця credentials у `opencode.db` | ✅ |

### 11.3 «Два сервери» — в чому плутанина **[V]**

Насправді сервер **один**: десктопний sidecar є тим самим фоновим сервісом, до якого підключається CLI.

```bash
$ opencode service status          # V2 CLI
http://127.0.0.1:49374

$ opencode api get /api/info
{"version":"2.3.0","pid":1321585, ...}   # pid 1321585 = opencode-cli від десктопу
```

Плутанину створює **старий CLI у терміналі**: `~/.opencode/bin/opencode` — це версія **1.19.5 (V1)**,
зовсім інша програма (немає команд `service`/`api`, плагіни через `@opencode-ai/plugin@1.x`,
Legacy `auth.json`). Вона не знає про V2-реєстрацію сервісу, тому піднімає власний V1-сервер
зі своїм набором ключів — звідди й «ключі не дістати».

**Виправлення (зроблено 2026-11-18):**

```bash
bun install -g --trust @opencode/cli@2.3.2     # → ~/.bun/bin/opencode (2.3.2)
```

`~/.bun/bin` стоїть у PATH **раніше** `~/.opencode/bin`, тому тепер:

```bash
$ which opencode      → /home/anton/.bun/bin/opencode
$ opencode --version  → opencode v2.3.2
$ opencode service status → http://127.0.0.1:49374   (те саме, що в десктопі)
```

Старий V1-бінарник залишено як запасний варіант (`~/.opencode/bin/opencode`), видалити можна окремо.

### 11.4 Ключі **[V]**

- V2 зберігає кредіали в `opencode.db` (інтеграції). Робочий ключ OpenRouter:
  `cred_19e024767001hf16nlMhCNUVj7` («OpenRouter»), читається будь-яким сервером через
  `ctx.integration.connection.active("openrouter")` → `resolve(connection)` → `{ type, key }`.
- У legacy `auth.json` лежить **застарілий** ключ (`sk-or-v1-353…`), який дає
  `401 {"error":{"message":"User not found."}}`. Це не проблема доступу, а просто дубль.
  Чистка: `opencode auth list` → `opencode auth logout openrouter` (за бажанням).

### 11.5 Як плагін потрапляє в десктоп **[D]**

- Десктоп завантажує GUI-частини плагінів **зі свого сервера**, а той читає плагіни з
  `opencode.json(c)` (глобального і проєктних). TUI читає свої TUI-частини з `cli.json`.
- Отже: **серверна частина** плагіна, вказана в глобальному `~/.config/opencode/opencode.json(c)`,
  працює і в десктопі, і в терміналі — бо це той самий сервер.
- **GUI-частина** (`./gui-experimental`) потрібна лише для нативного UI в десктопі.

### 11.6 Можливості GUI-частини (десктоп) **[D]**

- `Panel` — вкладка в бічній панелі сесії (список/пошук пам'яті, статистика, видалення).
- `Command` — команда в палітрі + слэш-команда (`slash: { name, arguments: true }`).
- `Settings` — сторінка налаштувань плагіна; `MenuItem` (`session.panel`, `server.add`, `server.row`).
- `Store.global` / `Store.session` — стан, що зберігається в БД застосунку.
- `main(ctx)` — код у Electron main-процесі (Node-вбудовані модулі, `electron`).
- Зв'язок GUI ↔ сервер: RPC-частина пакета (`./rpc`, `Rpc.define`) + `ctx.client.rpc(Memory)`.
- Збірка GUI: обов'язково **один CommonJS-файл** (`dist/gui-experimental.cjs`), vite-пресет
  `@opencode/plugin/gui/vite`; dev-залежності: `vite`, `vite-plugin-solid`, `solid-js`.

```ts
// vite.config.ts
import { defineConfig } from "vite"
import { gui } from "@opencode/plugin/gui/vite"
export default defineConfig({ plugins: [gui()] })   // entry src/gui.tsx → dist/gui-experimental.cjs
```

---

## 12. Безкоштовні моделі: точні ліміти (перевірено 2026-11-19)

### 12.1 OpenRouter **[V]**

Офіційна таблиця (`openrouter.ai/docs/api_reference/limits`) і `GET /api/v1/key`:

| Куплено кредитів (за весь час) | Запитів/хв | Запитів/день |
| --- | --- | --- |
| < 10 | 20 | **50** |
| ≥ 10 | 20 | **1000** |

Стан акаунта розробника (запит до `/api/v1/key`):

```json
{ "is_free_tier": false, "usage": 4.21,
  "free_model_daily_requests": { "used": 0, "limit": 50, "remaining": 50 } }
```

Тобто 50/день — не помилка, а поточна сходинка; ліміт скидається щодня (UTC). Повідомлення
`429 free-models-per-day` радить додати кредити, щоб відкрити 1000/день. Ключ із `auth.json`
застарілий (`401 User not found`), робочий — інтеграція `openrouter` у `opencode.db`.

### 12.2 Kilo Gateway **[V]**

- Base URL: `https://ai-gateway.kilo.ai/api/v1` (OpenAI-compatible).
- Безкоштовні моделі — з суфіксом `:free`; **анонімний доступ дозволений саме для них**.
- Ліміт: **200 запитів/год на IP** (і для анонімних, і для автентифікованих) ≈ 4800/добу.
- У каталозі гейтвею 473 моделі, з них **11 безкоштовних**, серед них:
  `baidu/ernie-5.5-flash-preview:free`, `nvidia/nemotron-3.5-lightning:free`,
  `nvidia/nemotron-3.5-ultra-550b-a55b:free`, `cohere/north-mini-code:free`, `particle-ai/particle-1:free` та ін.
- Перевірено реальним запитом: `POST /chat/completions` без ключа, модель
  `baidu/ernie-5.5-flash-preview:free`, `response_format: json_schema` → **200 OK, 3.7 с, валідний JSON**.
- OpenCode вже має провайдер `kilo` з цими моделями (`opencode models | grep '^kilo/.*:free'`).

### 12.3 OpenCode Console (провайдер `opencode`) **[V]**

У каталозі 48 моделей, серед них безкоштовні: `deepseek-v4.1-flash-free`, `big-pickle`,
`flint-40b-free`, `iceman-free`, `longcat-2.5-free`, `mimo-v2.6-flash-free`,
`nemotron-3.5-lightning-free`, `tidepool-alpha-free` та ін. Частина має власні денні ліміти
(наприклад LongCat 2.5 Free — 100/день); загальний ліміт Console не публікує числом.
Провайдер уже автентифікований у користувача.

### 12.4 Висновок для Analyzer

Найдешевший і найнадійніший шлях — **не тримати ключів у плагіні взагалі**: викликати
`ctx.experimental.generate.text({ model: { providerID, id }, prompt })`, який використовує
провайдерів і кредіали самого OpenCode.

Перевірено на живому сервері:

| Модель | Результат |
| --- | --- |
| `kilo/baidu/ernie-5.5-flash-preview:free` | 200, 1.36 с |
| `kilo/nvidia/nemotron-3.5-lightning:free` | 200, 1.41 с |
| `opencode/deepseek-v4.1-flash-free` | 502 (upstream) — саме такий випадок має покривати ланцюжок |
| `kilo/does/not-exist:free` | 404 `ModelNotFoundError` (типізована помилка) |

Обмеження `experimental.generate.text`: лише `prompt` + `model`, без system-повідомлення,
`response_format`, температури й `max_tokens`. Тому інструкції та JSON-схема вкладаються в
сам prompt, а відповідь валідується локально.

## 13. «Крок у сесії» (Згадую) — що реально доступно

Перевірено типи та поведінку V2:

| Спосіб | Що це дає | Обмеження |
| --- | --- | --- |
| `event.system.push(...)` у хуку `context` | пам'ять доходить до моделі | **невидимо** в UI |
| `ctx.session.synthetic({ text })` | видиме повідомлення в сесії | потрапляє в історію і в контекст моделі |
| `session.status` | лише `idle / retry / busy` | не можна задати свій текст |
| `ctx.session.background` | переводить активні tool-виклики у фон | не UI-крок |
| **tool** (`ctx.tool.transform`) | звичайний крок інструмента в сесії, з `progress` | викликає модель (або команда), не автоматичний хук |

Висновок: API для довільного «кроку думки» немає. Найближчий підтримуваний еквівалент —
**tool**: у плагіні зареєстровано `memory_search`, який під час виконання показує
`progress: { status: "Згадую…" }` і повертає знайдені спогади. Автоматичне підвантаження
залишається невидимим (це найкращий UX і нуль зайвих токенів), а сам факт використання
пам'яті видно у відповіді моделі та в `/memory` (лічильник `use_count`).
