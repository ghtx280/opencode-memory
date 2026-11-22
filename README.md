# opencode-memory

Плагін довгострокової пам'яті для **OpenCode V2** (`@opencode/plugin` 2.x).
Працює і в **OpenCode Desktop**, і в терміналі — бо це один і той самий сервер
(десктоп запускає власний CLI як спільний фоновий сервіс).

OpenCode запам'ятовує факти про користувача, проєкти та попередні обговорення
**автоматично**, і підвантажує в контекст лише релевантне поточному запиту — не всю історію.

> **Статус: Етапи 1–4 завершено.** Працюють: SQLite-схема з міграціями, Global/Project memory,
> FTS5-пошук, команда `/memory`, tool `memory_search` зі кроком «Згадую…», автоматичний
> інжект релевантних спогадів, **Analyzer із ланцюжком моделей** (факти з розмови зберігаються
> автоматично), **фонова індексація історії** (L1 сесії, L2 рішення/факти, L3 фрагменти) та
> ієрархічний пошук із витягуванням оригінальних фрагментів. Далі — якість пам'яті (Етап 5).
> Деталі: [`docs/architecture.md`](docs/architecture.md) §13–15.

## Що вже працює

| Можливість | Стан |
| --- | --- |
| Глобальна пам'ять (видна в усіх проєктах) | ✅ |
| Пам'ять проєкту (ізольована за `project.id`) | ✅ |
| Дублікати, оновлення фактів (`supersedes`), конфлікти, історія змін | ✅ |
| FTS5-пошук + фільтри scope/project/category/importance, LIKE-fallback | ✅ |
| `/memory` — search / list / stats / inspect / add / edit / delete / forget / privacy | ✅ |
| Tool `memory_search` (крок «Згадую…» у сесії) | ✅ |
| Автоматичний інжект релевантної пам'яті перед відповіддю | ✅ |
| Бюджет контексту (2000 токенів за замовчуванням) | ✅ |
| SQLite WAL, транзакції, міграції, один writer | ✅ |
| Analyzer WRITE/RETRIEVE (ланцюжок моделей, без ключів у плагіні) | ✅ |
| Durable черга запису (retry, backoff, відновлення після рестарту) | ✅ |
| Деградація без блокування, коли analyzer недоступний | ✅ |
| Фонова індексація історії (L1/L2/L3), інкрементальна | ✅ |
| Ієрархічний пошук + оригінальні фрагменти | ✅ |
| /memory sessions, topics, reindex | ✅ |

## Встановлення

```bash
# 1) V2 CLI у PATH (десктоп уже використовує V2)
bun install -g --trust @opencode/cli@2.3.2

# 2) плагін у ГЛОБАЛЬНИЙ конфіг — його читає і десктоп, і сервер CLI
```

```jsonc
// ~/.config/opencode/opencode.json(c)
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "/шлях/до/opencode-memory",
      "options": {
        "database": { "path": "~/.local/share/opencode/memory/memory.db" },
        "context": { "budgetTokens": 2000, "maxResults": 8 },
        "quality": { "autoSave": true, "minImportance": 2 },
        "privacy": { "redact": true, "excludedSessions": [] },
        "logging": { "level": "info" }
      }
    }
  ]
}
```

## Analyzer: ланцюжок моделей (Етап 3, конфіг уже підтримується)

Провайдер і модель **не зашиті в код**. Ланцюжок задається масивом; при збої одного
елемента використовується наступний.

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

- `backend: "opencode"` — через `ctx.experimental.generate.text`; **ключі не потрібні**,
  використовуються провайдери й кредіали самого OpenCode.
- `backend: "openai-compatible"` — прямий HTTP; ключ лише з `apiKeyEnv` (ім'я змінної
  оточення), ніколи з `opencode.json`.
- Невдалий елемент вимикається на `cooldownMs`; якщо впали всі — сесія працює далі без пам'яті.

### Безкоштовні ліміти (перевірено 2026-11-19)

| Провайдер | Ліміт | Моделі |
| --- | --- | --- |
| Kilo Gateway (`kilo`) | **200 запитів/год на IP**, анонімно для `:free` | 11 безкоштовних |
| OpenRouter (`openrouter`) | **50/день** (< $10 куплено), 1000/день (≥ $10) | 12 безкоштовних |
| OpenCode Console (`opencode`) | без публічного числа, частина моделей має свої денні ліміти | ~11 безкоштовних |

## Команди

```
/memory                     огляд і швидка статистика
/memory search <query>      пошук (--scope global|project|both, --limit N)
/memory list                список (--scope, --category, --limit)
/memory stats               лічильники за scope/статусом/категорією
/memory inspect <id>        деталі, джерело, історія змін
/memory add <text>          додати (--scope, --category, --importance 1-5, --key)
/memory edit <id> <text>    змінити
/memory delete <id>         soft-delete
/memory forget <query>      видалити все, що збігається
/memory analyzer            стан ланцюжка моделей (cooldown, остання помилка)
/memory sessions            проіндексовані сесії (L1)
/memory topics <query>      рішення та факти з минулих сесій (L2)
/memory reindex [id|all]    переіндексувати поточну сесію або весь проєкт
/memory privacy             що саме йде назовні
```

## Розробка

```bash
npm install
npm run check        # typecheck + збірка + тести (83 тести)
bun test
```

## Документація

- [`docs/research.md`](docs/research.md) — дослідження V2 API, десктоп/TUI, ліміти моделей.
- [`docs/architecture.md`](docs/architecture.md) — архітектура, схема БД, потоки, план етапів.
- [`spike/README.md`](spike/README.md) — як відтворити перевірку на живому V2.

## Фонова індексація

Після завершення ходу сесії плагін індексує нові повідомлення у фоні:

- **L1** — сесія: назва, короткий опис, теми, дата;
- **L2** — факти/рішення з причинами та посиланням на session/message;
- **L3** — фрагменти повідомлень (offsets + короткий опис).

Повторно обробляються лише нові або змінені повідомлення (sha256). За один прогін
обробляється не більше batchSize × maxBatchesPerRun, щоб не вичерпати денний ліміт
безкоштовної моделі; решта добирається наступного разу.

/memory reindex all переіндексовує всі сесії проєкту — це може витратити багато
запитів до моделі, запускайте за потреби.

Під час пошуку спочатку перевіряються L1 → L2 → L3, а оригінальні повідомлення
витягуються зі сховища OpenCode лише для 2 найкращих фрагментів (до 600 символів).
