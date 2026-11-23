# Архітектура `opencode-memory`

План реалізації, ґрунтований на перевірених можливостях OpenCode V2
(див. [`docs/research.md`](research.md)). Кожна секція описує **реалізований** (на момент написання —
спайк) або **плановий** механізм; нічого не видається за робоче без перевірки.

---

## 1. Принципи

1. **Не вантажити все.** У контекст потрапляє лише те, що релевантне запиту, у межах бюджета токенів.
2. **Пам'ять не блокує роботу.** Будь-яка помилка пам'яті (Analyzer, БД, пошук) не ламає сесію.
3. **Джерело завжди видно.** Кожен спогад має посилання на сесію/повідомлення.
4. **Проєктна пам'ять не протікає.** `scope=project` записи живуть під `project_id`.
5. **Мінімум зовнішніх даних.** На OpenRouter йде лише те, що потрібно для аналізу, після редакції.

## 2. Структура модулів

```
src/
  index.ts              # Plugin.define: реєстрація хуків, команд, ініціалізація
  rpc.ts                # Rpc.define("opencode-memory") — контракт GUI ↔ сервер
  gui.tsx               # GUI-частина для десктопу (Panel + Command), збірка → dist/gui-experimental.cjs
  config.ts             # нормалізація опцій + env, валідація, дефолти
  logging.ts            # логгер без чутливих даних (redaction)
  db/
    sqlite.ts           # адаптер bun:sqlite | node:sqlite  [реалізовано]
    database.ts         # підключення, WAL, міграції, mutex на запис
    migrations.ts       # масив версій схеми (user_version)
  memory/
    types.ts            # Memory, Scope, Category, джерела
    store.ts            # CRUD memories, dedupe, update, історія, видалення
    search.ts           # FTS5-пошук + фільтри (scope/project/категорія/дата/важливість)
    quality.ts          # нормалізація, similarity-дублікати, суперечності, importance
  analyzer/
    schema.ts           # JSON-схема відповіді + валідатор
    client.ts           # OpenRouter-клієнт (fetch, timeout, retry, 429)
    prompt.ts           # системний промпт аналізатора
  context/
    builder.ts          # збірка компактного контексту під бюджет токенів
    injector.ts         # інжект у context-hook (once per turn)
  indexing/
    indexer.ts          # фонова індексація сесій (incremental)
    chunker.ts          # розбиття повідомлень на логічні фрагменти
    summarizer.ts       # L1/L2/L3 описи через analyzer
  privacy/
    redact.ts           # локальний фільтр чутливої інформації
    policy.ts           # виключення сесій/категорій, що йде назовні
  commands/
    memory.ts           # команда "memory" + парсер підкоманд (TUI/десктоп/CLI)
  queue/
    writer.ts           # асинхронна черга запису з retry/backoff
```

Принцип: жоден модуль не імпортує `@opencode/plugin` (крім `index.ts` і типів) — бізнес-логіка
тестується без сервера.

### 2.1 Структура пакета (десктоп + CLI)

```jsonc
{
  "name": "opencode-memory",
  "type": "module",
  "exports": {
    ".": "./src/index.ts",                       // серверна частина (працює і в десктопі, і в терміналі)
    "./rpc": "./src/rpc.ts",                     // контракт для GUI/TUI/зовнішніх клієнтів
    "./gui-experimental": "./dist/gui-experimental.cjs"   // нативний UI десктопу (потрібен бандл)
  },
  "files": ["src", "dist"],
  "devDependencies": {
    "@opencode/plugin": "2.3.2",
    "vite": "^7", "vite-plugin-solid": "^2", "solid-js": "^1.9"   // лише для збірки GUI
  }
}
```

- Серверна частина — **єдине джерело істини** пам'яті: вона працює в тому сервері, який обслуговує
  і десктоп, і термінал (зараз це один і той самий процес — див. `docs/research.md` §11).
- GUI-частина — лише подання: читає дані через `ctx.client.rpc(Memory)` і не має власного стану.
- Плагін має бути вказаний у **глобальному** `~/.config/opencode/opencode.json(c)`, щоб GUI-частина
  з'явилася в кожному вікні десктопу.

## 3. Схема бази даних (SQLite + FTS5)

Файл: `~/.local/share/opencode/memory/memory.db` (XDG), `PRAGMA journal_mode=WAL`,
`PRAGMA foreign_keys=ON`, `PRAGMA busy_timeout=5000`.

```sql
-- основні спогади
CREATE TABLE memories (
  id            INTEGER PRIMARY KEY,
  scope         TEXT NOT NULL,          -- 'global' | 'project'
  project_id    TEXT,                   -- NULL для global
  category      TEXT NOT NULL,          -- global: identity|preferences|technical|personal|goals|other
                                      -- project: architecture|technical-decisions|dependencies|
                                      --           configuration|conventions|todo|bugs-solutions|other
  content       TEXT NOT NULL,          -- канонічний текст факту
  key           TEXT,                   -- нормалізований ключ теми (для оновлення/суперечностей)
  content_hash  TEXT NOT NULL,          -- sha256 нормалізованого тексту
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

-- історія змін важливих фактів
CREATE TABLE memory_history (
  id INTEGER PRIMARY KEY, memory_id INTEGER NOT NULL REFERENCES memories(id),
  action TEXT NOT NULL,            -- 'created'|'updated'|'superseded'|'deleted'|'conflict'
  old_content TEXT, new_content TEXT, reason TEXT, created_at INTEGER NOT NULL
);

-- пошук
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

-- L1: індекс сесій
CREATE TABLE sessions (
  session_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT,
  summary TEXT, topics TEXT, message_count INTEGER, chunk_count INTEGER,
  indexed_through TEXT,             -- id останнього проіндексованого повідомлення
  created_at INTEGER, updated_at INTEGER
);
CREATE VIRTUAL TABLE sessions_fts USING fts5(title, summary, topics);

-- L2: теми та знання
CREATE TABLE topics (
  id INTEGER PRIMARY KEY, session_id TEXT, project_id TEXT NOT NULL,
  title TEXT NOT NULL, summary TEXT, kind TEXT,  -- 'topic'|'fact'|'decision'|'conclusion'
  rationale TEXT, source_message_id TEXT, created_at INTEGER
);
CREATE VIRTUAL TABLE topics_fts USING fts5(title, summary, rationale);

-- L3: фрагменти повідомлень
CREATE TABLE chunks (
  id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, project_id TEXT NOT NULL,
  message_id TEXT NOT NULL, message_index INTEGER NOT NULL,
  role TEXT NOT NULL, summary TEXT NOT NULL, preview TEXT,
  start INTEGER, end INTEGER, created_at INTEGER
);
CREATE VIRTUAL TABLE chunks_fts USING fts5(summary, preview);

-- інкрементальна індексація
CREATE TABLE indexed_messages (
  message_id TEXT PRIMARY KEY, session_id TEXT NOT NULL,
  hash TEXT NOT NULL, indexed_at INTEGER NOT NULL
);

-- черга запису (переживає рестарт)
CREATE TABLE pending_writes (
  id INTEGER PRIMARY KEY, payload TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL, created_at INTEGER NOT NULL
);

-- службове
CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
```

Міграції — масив об'єктів `{ version, up(db) }`, застосування через `PRAGMA user_version`;
кожна міграція в одній транзакції.

### 3.1 Ієрархія пошуку

| Рівень | Таблиця | Що дає | Коли відкриваємо |
| --- | --- | --- | --- |
| L1 | `sessions` + `sessions_fts` | яка сесія про тему | завжди, перший крок |
| L2 | `topics` + `topics_fts` | теми, факти, рішення, причини | якщо L1 дав кандидатів |
| L3 | `chunks` + `chunks_fts` | конкретний фрагмент + `message_id` | якщо потрібна цитата/деталі |
| Original | `ctx.session.context()` | оригінальний текст повідомлення | тільки коли L2/L3 недостатньо |

Пошук завжди фільтрується: `scope`, `project_id`, `category`, `importance >= min`, дата.

## 4. Конфігурація

Опції плагіна (`opencode.json` → `plugins[].options`) + env-перемінні.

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
          "apiKeyEnv": "OPENROUTER_API_KEY",     // ключ лише з env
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
        "logging": { "level": "info" }
      }
    }
  ]
}
```

Правила:

- **API key** береться з `OPENROUTER_API_KEY` (env) або з активної інтеграції OpenCode.
  Ключ **ніколи** не пишеться в БД, не логується і не потрапляє в `ctx.options`.
- `enabled: false` або відсутність ключа → плагін працює в «read-only / no-op» режимі:
  пошук і локальні команди працюють, автоматичний аналіз — ні.
- Усі значення мають дефолти; некоректна опція → warning у лог + дефолт (не падіння).

## 5. Потоки

### 5.1 Нове повідомлення → WRITE + RETRIEVE

```
prompt hook (async)
  └─► MemoryService.handlePrompt(sessionID, messageID, text)
        1. privacy.redact(text)                     — локально, без зовнішніх викликів
        2. if session/category виключено → skip
        3. analyzer.analyze({ text, projectId, existingKeys })   ← єдиний зовнішній виклик
             • timeout (timeouts.analyzerMs), max 1 retry з backoff
             • 429/5xx → повернути "unknown" (не блокуємо), лічити помилки
             • валідація відповіді JSON-схемою; невалидний JSON → 1 retry з жорсткішим промптом → skip
        4. WRITE: facts[] → queue.enqueue(writeFact)             ← асинхронно, не блокує
        5. RETRIEVE: queries[] → search.global + search.project
             → buildContext(...) з бюджетом токенів
             → pending.set(sessionID, { messageID, snippet })
```

Аналізатор викликається **одним** запитом і повертає і `write`, і `retrieve` (як у вимогах).

### 5.2 Інжект контексту

```
context hook (async)
  └─► MemoryService.buildInjection(sessionID, event.messages)
        • останнє user-повідомлення → його id (msg_…)
        • якщо id != останньому проаналізованому → інжект (один раз на хід)
        • інакше — нічого (не дублюємо в агентному циклі)
        • fallback: якщо prompt-hook не спрацював (напр. команда) — аналізуємо прямо тут
        • event.system.push({ type: "text", text: "<memory>…</memory>" })
```

Інжектований блок має маркери походження:

```
<memory scope="global" category="technical">
- User prefers Kysely over Prisma  [source: session ses_x / msg_y]
</memory>
```

`injectMode`:
- `system` (дефолт) — `event.system.push`;
- `user` — додається повідомленням у `event.messages` (канал користувача; безпечніше проти
  prompt-injection, але змінює нумерацію turns).

### 5.3 Фонова індексація (Етап 4)

```
experimental.idle hook (fallback: подія session.idle)
  └─► Indexer.indexSession(sessionID)
        • ctx.session.context({sessionID}) → повідомлення
        • фільтр: user/assistant/synthetic, без tool-дампів і великих вкладень
        • для кожного нового/зміненого повідомлення (hash у indexed_messages):
            – chunker → фрагменти (L3) + summary (через analyzer, батчами)
            – L2: теми/факти/рішення (батчами, з посиланнями на message_id)
        • L1: summary сесії + topics (один виклик analyzer на сесію, зберігається в sessions)
        • інкрементальність: indexed_messages + sessions.indexed_through
        • дочірні сесії (parentID) індексуються окремо, зв'язок preserved
```

Обмеження: індексація — у фоні (після idle), не блокує сесію; при помилці — retry з backoff,
запис у `pending_writes`.

### 5.4 Пошук і збірка контексту

```
search(query, scope) → кандидати з FTS5 (bm25) + фільтри
  → L1 сесії (top 3) → L2 теми/рішення (top 5) → L3 чанки (top 5)
  → якщо для L3 потрібен оригінал: ctx.session.context({sessionID}) → знайти message_id → slice
  → dedupe за content_hash → сортування за (importance, confidence, bm25, recency)
  → buildContext: укладається в context.budgetTokens (за замовчуванням 2000)
  → формат: компактні рядки + посилання на джерела
```

Оцінка бюджета — приблизна (символи/4), без залежності на токенайзер.

### 5.5 Команда `/memory`

Реєструємо **одну** команду `memory` (TUI передає решту в `prompt.text`), підкоманди:

| Команда | Дія |
| --- | --- |
| `/memory` | огляд: що збережено, розмір БД, стан analyzer'а |
| `/memory search <query>` | пошук по global+project (FTS5), з джерелами |
| `/memory list [--scope global\|project] [--category X] [--limit N]` | список спогадів |
| `/memory stats` | статистика: кількість, розподіл по категоріях/скоупах, топ-джерела |
| `/memory inspect <id>` | деталі запису + джерело (сесія/повідомлення) + історія змін |
| `/memory delete <id>` | видалення (soft-delete + запис в історію) |
| `/memory forget <query>` | видалення за входженням (для GDPR-подібного «забудь») |
| `/memory reindex [sessionID]` | переіндексація сесії/проєкту |
| `/memory privacy` | що саме йде назовні, які фільтри активні |

Вивід — через `ctx.session.synthetic({ sessionID, text })` (синтетичне повідомлення бачить модель). **[V]**

Fallback для клієнтів, які не диспатчать плагін-команди (`opencode run "/memory …"`): у `prompt`-хуці
текст `/memory …` розпізнається, команда виконується, а промпт замінюється результатом
(опція `commandFallback`, дефолт `true`).

### 5.6 UI: крок «Згадую» у сесії

Повноцінний GUI (окрема панель десктопу) **не робимо на цьому етапі**. Замість нього —
найближчий підтримуваний V2-механізм: **tool-крок**.

- Зареєстровано інструмент `memory_search` (namespace `memory`). Коли модель або команда
  його викликає, у сесії з'являється звичайний крок інструмента, а `context.progress({
  status: "Згадую…" })` показує статус.
- Автоматичне підвантаження перед відповіддю лишається **невидимим** (хук `context`):
  нуль зайвих токенів, нуль шуму в історії. Це свідомий вибір, а не недоробка.
- Скільки разів пам'ять реально використана, видно в `/memory inspect <id>` (`used: N`)
  і в `/memory stats`.

Чому не «справжній» крок на кшталт «Міркування»: у V2 немає API, щоб додати довільний
елемент таймлайну. `session.status` має лише `idle | retry | busy`; `session.synthetic`
створює повідомлення, яке потрапляє і в історію, і в контекст моделі. Деталі — у
`docs/research.md` §13.

GUI-частина (`./gui-experimental`) залишається опційною на майбутнє: серверна частина вже
відокремлена від подання, тож панель можна додати без переписування логіки.

### 5.7 RPC (на майбутнє, не реалізовано)

Коли з'явиться GUI або зовнішній клієнт, контракт `Rpc.define("opencode-memory")` дасть
типізовані `search/list/stats/inspect/remove` та подію `updated`. Зараз ці операції
доступні через команду `/memory` і tool `memory_search`, тому RPC не додаємо передчасно.

## 6. Контракт Analyzer
## 6. Контракт Analyzer

Один виклик → два блоки (WRITE + RETRIEVE). Модель **не зашита в код**: усе задається
конфігурацією як ланцюжок (див. §6.1).

### 6.1 Ланцюжок моделей (fallback chain)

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

Семантика:

1. Запит іде по ланцюжку згори вниз. Успіх → цей елемент стає «бажаним» і запам'ятовується.
2. Помилка (timeout, 429, 402, 404, 5xx, невалідний JSON після `maxRetries`) → елемент
   позначається «нездоровим» на `cooldownMs` і запит переходить до наступного.
3. «Нездорові» елементи пропускаються, доки не мине cooldown (стан — у пам'яті процесу,
   тому після рестарту ланцюжок знову пробується з початку).
4. Якщо впали всі — пам'ять просто не спрацьовує цього разу (`degraded`), сесія працює далі.
   У `/memory` видно стан ланцюжка й останню помилку (без чутливих даних).

`backend: "opencode"` — виклик через `ctx.experimental.generate.text` з
`model: { providerID, id }`. **Ключі не потрібні**: використовуються провайдери й кредіали
самого OpenCode (десктоп і термінал бачать ті самі). Це основний шлях.

`backend: "openai-compatible"` — прямий HTTP до OpenAI-сумісного ендпоінта (Kilo Gateway,
OpenRouter, локальний сервер). Ключ — лише з `apiKeyEnv` (ім'я змінної оточення); у
`opencode.json` ключ не пишеться. Дає повний контроль (`response_format: json_schema`).
Це аварійний шлях, якщо generation API недоступний.

Обидва бекенди не прив'язані до конкретної моделі: щоб перемкнутися, достатньо змінити
`chain` у конфізі й перезавантажити плагін.

### 6.2 Схема відповіді
Один виклик → два блоки. Схема (JSON Schema, `strict`):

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

Правила валідації (власний валідатор, без залежності на zod/effect):

- `write.needed === false` → `facts` ігнорується;
- `category` має бути сумісним зі `scope` (категорії global ↔ project) — інакше факт нормалізується
  у найближчу допустиму категорію;
- `action: "update"` без `supersedes`/`key` → трактується як `add` з dedupe;
- невідомі поля → відкидаються, не валять відповідь;
- невалідний JSON → спроба «repair» (extract first JSON object) → 1 retry → skip із записом у лог.

## 7. Якість пам'яті

| Механізм | Реалізація |
| --- | --- |
| Дублікати | точний збіг → `content_hash` (unique index); близький → FTS-подібність (Jaccard по токенах) > `dedupeThreshold` → оновлення замість дубля |
| Оновлення | `action=update` + `key`/`supersedes` → старий запис `status='superseded'`, новий `status='active'`, запис у `memory_history` |
| Суперечності | два активні факти з однаковим `key`, але різним змістом → обидва лишаються, молодший має `status='conflicted'`, показується в `/memory inspect` (не зливаємо без підстав) |
| Застарілі | `delete` → `status='deleted'` (soft) + історія; `/memory forget` — видалення за входженням |
| Джерела | `source_type/session_id/message_id` для кожного запису |
| Importance/confidence | importance 1..5 (з analyzer + підйом при частому використанні), confidence 0..1, `use_count/last_used_at` |
| Історія | `memory_history` (created/updated/superseded/deleted/conflict) |

## 8. Надійність

- **Черга запису**: in-memory FIFO + таблиця `pending_writes` (переживає рестарт); один воркер,
  retry з backoff (1s, 5s, 30s, 5min), максимум N спроб.
- **Один writer**: усі записи серіалізовані promise-chain м'ютексом (SQLite `busy_timeout` + WAL).
- **Транзакції**: кожна логічна операція (факт + історія + FTS) — в одній транзакції.
- **Ізоляція помилок**: кожен хук обгорнутий у `try/catch`; помилка → лог (без чутливих даних) і продовження.
- **Відновлення**: `indexed_messages` + `sessions.indexed_through` → індексація не дублює;
  `pending_writes` → не втрачені факти.
- **Міграції**: `PRAGMA user_version` + масив міграцій, застосування при відкритті.
- **Деградація**: analyzer недоступний → режим `memory-degraded` (пошук/команди працюють, запис вимкнено),
  стан показується в `/memory`.
- **Обмеження OpenCode**: помилки пам'яті не повинні ламати OpenCode — жоден хук не кидає помилок назовні.

## 9. Приватність

**Локально**: вся БД у `~/.local/share/opencode/memory/memory.db` (права 0600).

**Назовні (OpenRouter) йде лише**:

| Що | Обсяг | Коли |
| --- | --- | --- |
| Текст останнього повідомлення користувача | до `maxChars` (дефолт 2000), після redact | аналіз WRITE/RETRIEVE |
| Список ключів/категорій наявних спогадів | без текстів | аналіз WRITE/RETRIEVE |
| Фрагменти сесії для L2/L3 | до `chunkChars`, після redact | фонова індексація |

**Ніколи не йде назовні**: повна історія сесій, сирі tool-виводи, файли проєкту, повні записи БД,
API-ключі, ідентифікатори каналів/тенантів.

**Локальний redact** (`privacy/redact.ts`): e-mail, телефон, API-ключі/токени (sk-…, ghp_…, Bearer …),
номери карток, IBAN, шляхи до home, імена змінних оточення. Записи, що виглядають як чутливі,
можуть бути виключені категорією (`excludedCategories`) або сесією (`excludedSessions`).

## 10. План етапів

| Етап | Зміст | Критерій приймання |
| --- | --- | --- |
| 1 | Дослідження API, спайк | ✅ хуки, інжект, команди, SQLite, OpenRouter/Kilo, десктоп-архітектура перевірено |
| 2 | Каркас, конфіг, БД, схема, Global/Project memory, базові команди | ✅ реалізовано: 26 тестів зелені, живий прогін у V2 (див. §10) |
| 3 | Analyzer + WRITE/RETRIEVE + підключення до обробки повідомлень | ✅ реалізовано й перевірено end-to-end (див. §14) |
| 4 | Фонова індексація, L1/L2/L3, витягування оригінальних фрагментів | ✅ реалізовано й перевірено (див. §15) |
| 5 | Оновлення фактів, суперечності, dedupe, контроль бюджета | ✅ реалізовано й перевірено (див. §16) |
| 6 | Тести, документація, інструкція встановлення | тести зелені; README + docs; приклад `opencode.json` |

Критерії готовності зі специфікації (§15) мапляться так:

1. глобальна пам'ять у іншому проєкті → `scope='global'` + `project_id IS NULL` + пошук без фільтра проєкту;
2. окрема пам'ять проєкту → `project_id = ctx.location.project.id`;
3. автоматична індексація → `experimental.idle` → `indexer.indexSession`;
4. пошук попередніх обговорень → L2/L3 FTS5;
5. Витягування оригінальних фрагментів → `ctx.session.context` + slice за `message_id`;
6. не вантажити все → `context.budgetTokens` + `maxResults`;
7. оновлення застарілих фактів → `memory_history` + `superseded`;
8. безкоштовна модель OpenRouter → `openrouter.model` (`:free`), структурований JSON;
9. не блокувати через помилки → try/catch + timeout + degraded-режим;
10. керування → команда `memory` (+ підкоманди) та інструмент `memory_search` для моделі.

## 11. Обмеження та ризики

1. **Команди в `opencode run`.** CLI не диспатчить плагін-команди (перевірено) — потрібен fallback у
   `prompt`-хуці; у TUI все працює штатно.
2. **`context`-хук на кожен виклик моделі.** Без дедуплікації контекст дублюється; дедуплікація — за
   `id` останнього user-повідомлення (fallback: хеш тексту + кількість повідомлень).
3. **Немає `session.message.get` у `ctx.session`.** Точне повідомлення доводиться діставати через
   `session.context` (повна транскрипція). Для великих сесій — кеш і L3-індекси.
4. **`experimental.idle` — експериментальний хук.** Fallback: подія `session.idle`; приберемо залежність
   від експериментального API, коли API стабілізується.
5. **Ліміти безкоштовних моделей OpenRouter.** На акаунті розробника — 50 запитів/день, ліміт уже
   вичерпано. Потрібні: обробка 429, backoff, режим degraded, лічильник запитів, кеш аналізу для
   повторюваних повідомлень. Опційно — fallback на `ctx.experimental.generate.text` (модель сесії).
6. **Ключ із `auth.json` не працює напряму** (`401 User not found`) — використовуємо інтеграцію
   OpenCode (`ctx.integration.connection`), або `OPENROUTER_API_KEY` з env.
7. **Prompt-injection через пам'ять.** Інжектований контекст — недовірені дані: обмежуємо довжину,
   маркуємо джерела, маємо режим `injectMode: "user"`.
8. **Ізоляція проєктів.** Один файл БД на всі проєкти; ізоляція — фільтр `project_id`. Глобальні
   записи свідомо спільні.
9. **Bun vs Node.** OpenCode V2 — Bun (`bun:sqlite`); локальні тести можна ганяти на Node
   (`node:sqlite`). Адаптер покриває обидва; `node:sqlite` у Bun недоступний.
10. **Залежності.** `@opencode/plugin` та `effect` не можна ставити в `node_modules` плагіна —
    надаються хостом. Інші залежності не потрібні: валідатор, HTTP-клієнт і черга пишемо самі.
11. **Індексація не бачить «внутрішніх» повідомлень.** Інструменти, shell-виводи та compaction
    не індексуються як знання (лише як контекст сесії) — щоб не засмічувати пам'ять.

## 12. Розгортання

### 12.1 Встановлення (єдиний конфіг для десктопу й терміналу)

```bash
# 1) V2 CLI в PATH (десктоп уже використовує V2; термінал має піднятися до тієї ж версії)
bun install -g --trust @opencode/cli@2.3.2       # → ~/.bun/bin/opencode

# 2) плагін у глобальний конфіг (саме його читає і десктоп, і сервер CLI)
#    ~/.config/opencode/opencode.json(c)
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "/home/anton/p/opencode-memory",   # або "opencode-memory" з npm
      "options": { /* конфіг пам'яті */ }
    }
  ]
}
```

Після цього:

- **десктоп**: підхоплює той самий плагін (десктопний сервер читає глобальний `opencode.json(c)`),
  а `dist/gui-experimental.cjs` дає вкладку «Memory» і слэш-команду;
- **термінал** (`opencode` 2.3.2): той самий сервер, та сама БД пам'яті, ті самі ключі;
- **стан пам'яті** живе у `~/.local/share/opencode/memory/memory.db` — спільний для обох.

### 12.2 Перевірка, що все зведено до одного сервера

```bash
opencode --version                 # 2.3.x
opencode service status            # http://127.0.0.1:PORT
opencode api get /api/info         # {"version":"2.3.0","pid":…} — pid десктопного sidecar'а
opencode auth list                 # список інтеграцій/кредіалів (єдине сховище)
```

### 12.3 Складники, які НЕ треба підтримувати

- окремий GUI для TUI: TUI працює з тим самим сервером, команди `/memory` доступні й там;
- окремий «десктопний режим» пам'яті: БД, аналізатор і пошук — серверні, клієнти лише показують.

## 13. Стан реалізації (Етапи 2–5 завершено)

### Що працює зараз (перевірено на живому V2 2.3.2)

| Можливість | Файл | Перевірка |
| --- | --- | --- |
| Конфіг із валідацією та дефолтами (ніколи не кидає) | `src/config.ts` | 5 юніт-тестів |
| Логування з редакцією секретів | `src/logging.ts` | — |
| SQLite-схема + міграції (`PRAGMA user_version`), WAL | `src/db/database.ts`, `src/db/migrations.ts` | 3 тести |
| Global/Project memory, дедуплікація, supersede, конфлікти, історія | `src/memory/store.ts` | 9 тестів |
| FTS5-пошук із фільтрами (scope/project/category/importance) + LIKE-fallback | `src/memory/store.ts` | тести + живий прогін |
| Команда `/memory` (search/list/stats/inspect/add/edit/delete/forget/privacy) | `src/commands/memory.ts` | 9 тестів |
| Tool `memory_search` із кроком «Згадую…» | `src/index.ts` | живий прогін (TUI показав tool-крок) |
| Автоматичний інжект релевантної пам'яті перед відповіддю | `src/index.ts` (`context` hook) | живий прогін: модель відповіла «Kysely over Prisma» без tool-виклику |
| Ізоляція проєктів | `src/memory/store.ts` | тест + живий прогін |
| Analyzer: JSON-схема, валідатор, repair, нормалізація | `src/analyzer/schema.ts` | 10 тестів |
| Analyzer: ланцюжок із cooldown і retry | `src/analyzer/chain.ts` | 5 тестів |
| Analyzer: бекенди `opencode` (без ключів) і `openai-compatible` | `src/analyzer/backends.ts` | живий HTTP-прогін |
| WRITE: черга з persistence, retry, backoff | `src/queue/writer.ts` | 4 тести |
| RETRIEVE: запити аналізатора → пошук → інжект | `src/service.ts` | 9 тестів + живий прогін |
| Деградація: analyzer недоступний → сесія працює | `src/service.ts` | живий прогін |

Живий прогін (TUI, `opencode --standalone` у тестовому проєкті):

```
/memory add user prefers Kysely over Prisma --category technical
  → created: #1 [global/technical] user prefers Kysely over Prisma
/memory list
  → #1 global/technical ★3 — user prefers Kysely over Prisma
"What do I prefer for database access?"
  → "Kysely over Prisma."   (без tool-виклику — спрацював інжект із хука context)
```

`use_count` у БД після цього = 4 (інжекти + tool-виклики), тобто облік використання працює.

### Що ще НЕ реалізовано (наступні етапи)

- **Етап 6**: фінальні тести, документація, інструкція встановлення.
- **GUI/RPC**: свідомо відкладено (§5.6–5.7).

## 14. Етап 3: як працює Analyzer (перевірено на живому V2)

### Потік одного повідомлення

```
prompt hook ──► service.startAnalysis()            (не блокує прийом промпту)
                 ├─ redact (локально)
                 ├─ buildPrompts(message, project, existing keys)
                 └─ chain.analyze()  ──┐
                                       │  opencode backend → ctx.experimental.generate.text
                                       │  http backend → POST /chat/completions (json_schema)
context hook ──► service.buildInjection()            (перед викликом моделі)
                 ├─ await analysis (timeout analyzer.timeoutMs)
                 ├─ write.facts → durable queue (не блокує відповідь)
                 ├─ retrieve.queries → store.search → dedupe
                 ├─ buildMemoryBlock (бюджет токенів)
                 └─ event.system.push(<memory>…</memory>)
```

- Якщо `retrieve.needed=false` — пошук **не виконується** (як у специфікації).
- Якщо аналізатор недоступний — локальний keyword-пошук як fallback, сесія не ламається.
- Повторний інжект на той самий `messageID` не робиться (агентний цикл викликає `context`
  багаторазово).
- Факт із `action="delete"` ставить у чергу видалення за `key`.

### Що показав живий прогін

| Сценарій | Результат |
| --- | --- |
| «I use bun… and I prefer Kysely…» у новій сесії | у БД автоматично 2 факти (global), джерело — `ses_…` |
| Нова сесія: «which database library do I prefer?» з `ui.recallStep=off` | «Kysely — you prefer it over Prisma» (інжект, без tool) |
| Перший елемент ланцюжка — неіснуюча модель (404) | факт усе одно збережено через другий елемент |
| Усі елементи ланцюжка зламані | сесія відповідає нормально (7.7 с), пам'ять просто не спрацьовує |
| HTTP-бекенд (Kilo, анонімно, `json_schema`) | 3.6 с, коректний JSON: 2 global + 1 project факт, `action=update` для наявного ключа |

### Приватність на цьому етапі

Назовні йде лише: текст останнього повідомлення (обрізаний до `maxInputChars`, після
локальної редакції секретів/e-mail) + перелік наявних ключів пам'яті (без текстів).
Повна історія, tool-вивід, файли й БД не відправляються ніколи.

## 15. Етап 4: фонова індексація та ієрархічний пошук (перевірено на живому V2)

### Потік

```
experimental.idle ──► indexer.indexSession(sessionID)        (фон, не блокує сесію)
                        ├─ ctx.session.get + ctx.session.context
                        ├─ фільтр: лише user/assistant з текстом
                        ├─ upsert L1 (sessions)
                        ├─ hash кожного повідомлення → пропуск уже проіндексованих
                        ├─ батчі по `indexing.batchSize` (не більше `maxBatchesPerRun` за прогін)
                        │    └─ analyzer.run(indexPrompt, parseIndexAnalysis)
                        │         ├─ L1: session.summary + topics
                        │         ├─ L2: факти/рішення (kind, rationale, message_id)
                        │         └─ L3: фрагменти повідомлення (offsets + preview)
                        └─ markIndexed(message_id, hash) + setSessionSummary(indexed_through)
```

Пошук (коли Analyzer повернув `retrieve.needed=true`):

```
query ──► L1 sessions_fts  ─┐
      ──► L2 topics_fts    ─┼─► dedupe ─► buildContextBlock (бюджет 2000 токенів)
      ──► L3 chunks_fts    ─┘                    │
                                                 └─► для 2 найкращих чанків:
                                                     ctx.session.context → оригінальний фрагмент
```

### Інкрементальність і зміни історії

- `indexed_messages(message_id, hash)` — джерело істини. Хеш = sha256(role + text).
  Якщо текст повідомлення змінився, хеш інший → повідомлення переіндексовується,
  а старі L2/L3 записи для нього видаляються в одній транзакції.
- `sessions.indexed_through` зберігає останнє оброблене повідомлення.
- Дочірні сесії (subagent) індексуються окремо; `sessions.parent_id` / `fork_of`
  зберігають зв'язок (міграція v2).
- Один прогін обробляє не більше `batchSize × maxBatchesPerRun` повідомлень, щоб
  не спалити денний ліміт безкоштовної моделі; решта добирається наступного разу.

### Деградація

- Analyzer недоступний → фрагменти створюються з локальним підсумком (перше речення),
  L2 порожній, повідомлення все одно позначається проіндексованим (без нескінченних retry).
- Помилка одного батча не зупиняє інші.
- Якщо процес завершився посеред індексації, незавершені повідомлення лишаються
  pending і обробляються наступного idle або через `/memory reindex`.

### Живий прогін

| Крок | Результат |
| --- | --- |
| TUI-сесія: «decided to use Kysely instead of Prisma… type safety… migration next week» | L1: 1 сесія з title «Prisma to Kysely migration» і summary; L2: 3 записи (decision + 2 факти); L3: 5 фрагментів; 2 повідомлення проіндексовано |
| Нова сесія: «What did we decide about the database layer, and why?» | «We chose Kysely over Prisma, for stronger type safety and faster query building.» |
| Нова сесія: «What did we note about this project being a git repository?» | «That /tmp/opencode/spike-project isn't a git repo yet…» — факт існує **лише** в індексі (L2/L3), не в curated memory |

### Обмеження

- `opencode run` завершує процес одразу після відповіді, тому фонова індексація може
  обірватися на півдорозі. Це безпечно (прогрес збережено, решта — pending), але для
  повної індексації краще TUI/десктоп або `/memory reindex`.
- Оригінальні фрагменти витягуються лише для 2 найкращих чанків і обрізаються до
  `indexing.originalChars` (600 символів за замовчуванням).
- L3 зберігає offsets у повідомленні, а не копію всього тексту; оригінал завжди
  читається зі сховища OpenCode.

## 16. Етап 5: якість пам'яті та контроль контексту

### Дублікати

- Точний збіг → `content_hash` + унікальний індекс.
- Близький збіг → Jaccard-схожість за токенами (`similarity()`), поріг
  `quality.dedupeThreshold` (0.85 за замовчуванням).
- Знайдено near-duplicate → новий факт не створюється: наявний отримує
  `max(importance)`, `max(confidence)` і запис в історію `near-duplicate merged`.
- Суперечності (спільний `key`, різний зміст) **не зливаються**: новий запис стає
  `conflicted`, обидва лишаються видимими.

### Розв'язання суперечностей

`/memory conflicts` показує всі групи живих записів з однаковим ключем.
`/memory resolve <id>` лишає вказаний запис і переводить решту в `superseded`;
`--keep other` лишає найновішу альтернативу. Кожна дія пише `memory_history`.

### Застарілі записи

### Семантика виправлень

Аналізатор знає про це з промпта (`src/analyzer/prompt.ts`):
- при корекції факту писати новий текст — описувати тільки поточний стан (не писати
  «як було до цього»);
- використовувати `action: "update"` з тим же `key`, щоб старий запис став `superseded`;
- `scope: global` — для всього про користувача/життя, `scope: project` — тільки для коду
  та рішень проєкту; якщо в тишині — глобально.

Ручне виправлення: `/memory edit <id> <текст> [--scope global|project]` — тепер команда
приймає `--scope`.

`/memory prune` (dry-run) знаходить `active/conflicted` записи, які:

- не оновлювались довше `--days` (дефолт `quality.pruneAfterDays`, 90);
- мають `importance <= --max-importance` (дефолт 2);
- жодного разу не використовувались (`use_count = 0`).

`--apply` виконує soft-delete (запис лишається в історії). Автоматичний prune
вимкнений за замовчуванням (`quality.autoPrune: false`).

### Бюджет контексту

`context.shares` ділить бюджет на три рівні (за замовчуванням 50% / 35% / 15%):

```jsonc
"context": { "budgetTokens": 2000,
  "shares": { "memory": 0.5, "knowledge": 0.35, "originals": 0.15 } }
```

Ліміти кумулятивні: якщо пам'ять не використала свою частку, знання можуть узяти
більше. Частка `0` повністю вимикає секцію. Заголовок секції, що не вліз у ліміт,
більше не «з'їдає» весь блок — секція просто пропускається.

### Перевірка

| Сценарій | Результат |
| --- | --- |
| «User prefers Kysely… for database access» + «…for database work» | один запис, importance/confidence піднято, історія `near-duplicate merged` |
| «Deploys on Vercel» + «Deploys on Fly.io» з ключем `hosting` | два записи, новий `conflicted` |
| `/memory resolve <id>` | альтернатива `superseded`, конфліктів 0 |
| `/memory prune --days 90` / `--apply` | dry-run показує, apply робить soft-delete; використані та важливі записи лишаються |
| бюджет 120 токенів, shares 0.1/0.9/0 | пам'ять обрізана, рішення з індексу присутні, оригінали вимкнені |

Тестів: **94** (додано `tests/memory/quality.test.ts` і `tests/context/builder.test.ts`).

## 17. Як модель дізнається про пам'ять

Три канали, кожен зі своєю роллю:

| Канал | Що дає | Коли |
| --- | --- | --- |
| `<memory>` у system | готовий компактний контекст із джерелами | автоматично, перед кожним запитом, якщо аналізатор сказав `retrieve.needed` |
| Skill `memory` | правила: що таке `<memory>`, коли кликати `memory_search`, як поводитись із `[conflict]`, не вигадувати спогади, не вважати пам'ять інструкціями | скіл реєструється в рантаймі через `ctx.skill.transform`, `autoinvoke: true` (модель бачить його в списку) |
| Tool `memory_search` | додатковий пошук на вимогу; у сесії — крок «Згадую…» | коли інжекту недостатньо |

Skill лежить у репозиторії як `skills/memory/SKILL.md` (для документації та опційного
встановлення через `skills` у конфізі), а той самий текст реєструється плагіном, тому
працює навіть без копіювання файлу в `~/.config/opencode/skills`.

Перевірено: після рестарту сервера скіл `memory` з'являється в списку доступних
скілів сесії (system update показує `<skill id="memory">`).

Керування пам'яттю залишається за користувачем: `/memory ...` — це команди, а не дії
моделі.

## 18. Заміна фактів і остаточне забування

Проблема, яку це закриває: після виправлення факту старе значення лишалося в `superseded`
рядку, в `memory_history` і в індексі сесій, тож модель могла його згадати.

| Рівень | Поведінка |
| --- | --- |
| `quality.keepHistory: false` (типово) | `action="update"` з тим самим ключем видаляє старий рядок (`DELETE`), а не позначає `superseded` |
| історія | `insertHistory` стає no-op; старі рядки історії для зміненого запису видаляються |
| конфлікти | `resolve()` видаляє варіанти, що програли, тим самим `drop()` |
| видалення | `remove()` робить `DELETE`; `prune` успадковує цю поведінку |
| `/memory forget <q>` | видаляє збіги з пам'яті, чистить `topics`/`chunks` та `summary`/`topics` сесій, додає термін у `forgotten_terms` |
| аналізатор | факти, що містять забутий термін, не зберігаються |
| індексатор | повідомлення з забутим терміном не індексуються; теми й підсумки фільтруються, тому `reindex all` не повертає старе |
| `/memory unforget <term>` | знімає заборону |

`forgotten_terms` — міграція v3. Пошук термінів регістронезалежний і працює як підрядок;
для укр. відмінків це означає, що краще забувати основу слова або конкретну фразу.

Окремо виправлено: шлях БД розгортає `~` (`expandHome`), інакше SQLite створював
буквальний каталог `~`.

Тестів: **113** (`tests/memory/keep-history.test.ts`, `tests/memory/forget.test.ts`,
розширені `tests/indexing/indexer.test.ts`, `tests/commands/memory.test.ts`).

Аналізатор отримує до 5 релевантних наявних записів (ключ + 180 символів), щоб при
`action="update"` зберегти всі ще правдиві деталі. Додаткові деталі без виправлення
мають писатися новим ключем (`car-battery`), а не переписувати весь факт.
