// gui/init.ts
import plugin from "@opencode/plugin";
import ui from "@opencode/ui";

// gui/i18n.ts
var uk = {
  tabOverview: "Огляд",
  tabMemory: "Пам'ять",
  tabAnalyzer: "Аналізатор",
  tabSettings: "Налаштування",
  tabHelp: "Довідка",
  dialogTitle: "Пам'ять OpenCode",
  dialogDescription: "Довготривала пам'ять, аналізатор і налаштування плагіна opencode-memory",
  closeLabel: "Закрити",
  sidebarLabel: "Пам'ять",
  commandTitle: "Пам'ять: огляд і керування",
  commandDescription: "Відкрити вікно зі статистикою, конфліктами, аналізатором і налаштуваннями пам'яті",
  commandGroup: "Плагіни",
  refresh: "Оновити",
  refreshing: "Оновлюю…",
  refreshed: "Оновлено",
  refreshHelp: "Перечитати статистику та список записів із сервера",
  yes: "так",
  no: "ні",
  none: "немає",
  notAvailable: "—",
  unitMin: "хв",
  unitSec: "с",
  unitMs: "мс",
  unitByte: "Б",
  unitKB: "КБ",
  unitMB: "МБ",
  statusActive: "активна",
  statusConflicted: "конфлікт",
  statusSuperseded: "замінена",
  statusDeleted: "видалена",
  scopeGlobal: "глобальна",
  scopeProject: "проєктна",
  recallOff: "вимкнено",
  recallTool: "інструмент",
  recallSynthetic: "синтетичний",
  backendOpenAI: "OpenAI-сумісний",
  backendOpenCode: "OpenCode",
  category_identity: "особистість",
  category_preferences: "уподобання",
  category_technical: "технічне",
  category_personal: "особисте",
  category_goals: "цілі",
  category_architecture: "архітектура",
  category_technical_decisions: "технічні рішення",
  category_dependencies: "залежності",
  category_configuration: "конфігурація",
  category_conventions: "конвенції",
  category_todo: "TODO",
  category_bugs_solutions: "баги й рішення",
  category_other: "інше",
  serverUnavailable: "Сервер недоступний. Відкрийте робочий сервер OpenCode і спробуйте ще раз.",
  unknownServerError: "Невідома помилка сервера",
  rpcMissingSuffix: ". Серверний плагін opencode-memory не зареєстрував RPC-метод (перевірте, що серверний плагін завантажено й увімкнено).",
  rpcCapabilitySuffix: ". Перевірте дозвіл плагіна та його capability у plugin.toml.",
  errorTitle: "Помилка запиту до пам'яті",
  retry: "Повторити",
  loadingData: "Завантаження даних пам'яті…",
  fatalTitle: "Не вдалося отримати дані пам'яті",
  fatalHint: "Вікно звертається до серверного плагіна opencode-memory через RPC. Якщо плагін вимкнено або сервер не запущено, дані не надійдуть.",
  tryAgain: "Спробувати ще раз",
  loadingRecords: "Завантаження записів…",
  emptyQuery: "Нічого не знайдено за цим запитом.",
  emptyMemory: "У пам'яті поки немає записів для цієї області та фільтра.",
  noName: "Без назви",
  pluginEnabled: "Плагін увімкнено",
  pluginDisabled: "Плагін вимкнено",
  analyzerAllOk: "Аналізатор: усі {count} ланок ок",
  analyzerPaused: "Аналізатор: {unhealthy} з {total} на паузі",
  queuePending: "У черзі записів: {count}",
  queueEmpty: "Черга записів порожня",
  recallChip: "Recall: {value}",
  projectChip: "Проєкт: {value}",
  helpPluginStatus: "Показує, чи плагін увімкнено в конфігурації (enabled).",
  helpAnalyzerStatus: "Ланцюжок моделей-аналізаторів. Ланка на паузі тимчасово пропускається після збою або ліміту.",
  helpQueueStatus: "Записи в пам'ять, які чекають збереження у фоні (pending_writes).",
  helpRecall: "Крок, у якому пам'ять потрапляє в контекст: off — вимкнено, tool — інструмент memory_search, synthetic — автоматичний інжект.",
  helpProject: "ID поточного проєкту, до якого прив'язана проєктна пам'ять.",
  directory: "Каталог",
  dbFile: "Файл бази",
  dataUpdated: "Дані оновлено",
  lastAnalysis: "Останній аналіз",
  lastAnalysisNever: "ще не виконувався",
  lastAnalysisError: "Остання помилка аналізу: {error}",
  helpLastAnalysis: "Час останнього успішного розбору повідомлень аналізатором.",
  statsBlockTitle: "Поточна область: глобальна пам'ять + цей проєкт",
  statTotal: "Усього записів",
  statActive: "Активні",
  statConflicted: "Конфліктні",
  statSuperseded: "Замінені",
  statDeleted: "Видалені",
  statGlobal: "Глобальні",
  statProject: "Проєктні",
  statCategories: "Категорій",
  statTotalHelp: "Усі записи в поточній області (глобальні + цей проєкт) з усіма статусами.",
  statActiveHelp: "Актуальні факти, які використовуються для пошуку й контексту.",
  statConflictedHelp: "Записи з однаковим ключем і різним змістом, які треба розв'язати.",
  statSupersededHelp: "Старі версії фактів, замінені новішими (зберігаються лише з quality.keepHistory).",
  statDeletedHelp: "М'яко видалені записи (зберігаються лише з quality.keepHistory).",
  statGlobalHelp: "Записи, спільні для всіх проєктів (без видалених).",
  statProjectHelp: "Записи, що належать лише цьому проєкту (без видалених).",
  statCategoriesHelp: "Кількість категорій із хоча б одним активним записом у поточній області.",
  knowledgeTitle: "Знання (індекс сесій)",
  knowledgeDesc: "Фоновий індекс минулих сесій: описи, теми й фрагменти повідомлень для пошуку за старими розмовами.",
  knowledgeSessions: "Сесії (область)",
  knowledgeTopics: "Теми",
  knowledgeChunks: "Фрагменти",
  knowledgeMessages: "Повідомлення",
  knowledgeSessionsAll: "Сесії (уся база)",
  knowledgeTopicsAll: "Теми (уся база)",
  knowledgeChunksAll: "Фрагменти (уся база)",
  knowledgeMessagesAll: "Повідомлення (уся база)",
  databaseTitle: "База даних",
  databaseDesc: "Службові лічильники SQLite-бази пам'яті.",
  databaseAnalyzed: "Проаналізовано",
  databasePending: "Черга записів",
  databaseHistory: "Історія змін",
  databaseForgotten: "Забуті терміни",
  databaseAllTotal: "Усього в базі",
  databaseAllActive: "Активні / конфліктні",
  databaseAllScope: "Глобальні / проєктні",
  databaseOldest: "Найстаріший запис",
  databaseNewest: "Найновіший запис",
  categoriesTitle: "Категорії",
  categoriesDesc: "Розподіл активної пам'яті та дозволені категорії для кожної області.",
  categoriesDistribution: "Розподіл активної пам'яті в поточній області",
  categoriesEmpty: "Розподіл за категоріями порожній.",
  categoriesGlobal: "Глобальні категорії",
  categoriesProject: "Проєктні категорії",
  recentTitle: "Останні спогади ({count})",
  recentEmpty: "Спогадів ще немає.",
  conflictsTitle: "Конфлікти ({count})",
  conflictsEmpty: "Конфліктів немає.",
  sessionsTitle: "Проіндексовані сесії поточної області ({count})",
  sessionsEmpty: "Сесій ще не проіндексовано.",
  forgottenTitle: "Забуті терміни",
  sessionMessages: "{count} повід.",
  sessionChunks: "{count} фрагм.",
  sessionChild: "дочірня",
  sessionFork: "форк",
  sessionUpdated: "оновлено: {date}",
  sessionIndexedTo: "індекс до: {value}",
  memoryImportanceShort: "важл. {value}",
  memoryKeyPrefix: "ключ: {key}",
  memoryUpdated: "оновлено: {date}",
  memoryUses: "використань: {count}",
  memoryImportance: "важливість {value}",
  memoryConfidence: "впевненість {value}",
  memoryId: "id: {id}",
  memoryCreated: "створено: {date}",
  memoryLastUsed: "востаннє: {date}",
  memorySession: "сесія: {id}",
  memoryProject: "проєкт: {id}",
  helpStatusActive: "Поточний факт: використовується для пошуку й контексту.",
  helpStatusConflicted: "Є інший активний запис із тим самим ключем і іншим текстом. Розв'яжіть через /memory resolve <id>.",
  helpStatusSuperseded: "Запис замінено новішою версією; він не використовується.",
  helpStatusDeleted: "М'яко видалений запис.",
  helpScopeGlobal: "Глобальна пам'ять видима в усіх проєктах.",
  helpScopeProject: "Проєктна пам'ять видима лише в цьому проєкті.",
  searchPlaceholder: "Пошук у пам'яті: текст, тема, ключ…",
  scopeBoth: "Усі",
  scopeGlobalFilter: "Глобальні",
  scopeProjectFilter: "Проєктні",
  filterStatusLabel: "Статус",
  filterAll: "Усі",
  filterActive: "Активні",
  filterConflicted: "Конфлікти",
  filterSuperseded: "Замінені",
  memorySummaryQuery: "Запит: «{query}»",
  memorySummaryAll: "Усі записи (без пошукового запиту)",
  memorySummaryCount: "Показано: {shown} з {total}",
  pagePrev: "Назад",
  pageNext: "Далі",
  pageInfo: "Сторінка {page} з {pages}",
  memoryTabConflictsTitle: "Потребують розв'язання: конфлікти ({count})",
  analyzerDiagTitle: "Діагностика сервісу",
  analyzerAllHealthy: "Усі ланцюжки здорові",
  analyzerSomePaused: "Є ланцюжки на паузі",
  analyzerQueue: "Черга: {count}",
  analyzerLastRun: "Останній аналіз: {value}",
  analyzerTimeout: "Таймаут (загальний)",
  analyzerCooldown: "Пауза після збою",
  analyzerRetries: "Повторів",
  analyzerMaxChars: "Максимум символів входу",
  analyzerTimeoutHelp: "Скільки чекати відповідь аналізатора перед переходом до наступної ланки.",
  analyzerCooldownHelp: "На скільки ланка вимикається після збою або ліміту.",
  analyzerRetriesHelp: "Скільки разів повторювати запит до ланки перед переходом далі.",
  analyzerMaxCharsHelp: "Максимальна довжина тексту, який надсилається аналізатору.",
  analyzerLastError: "Остання помилка: {error}",
  analyzerChainTitle: "Ланцюжок аналізатора ({count} ланок)",
  analyzerRefresh: "Оновити діагностику",
  analyzerRefreshing: "Оновлюю…",
  analyzerRefreshed: "Оновлено",
  analyzerHealthy: "здоровий",
  analyzerPausedLink: "пауза",
  analyzerLinkNum: "№{index}",
  analyzerFailures: "збоїв: {count}",
  analyzerRetryAfter: "повтор після {date}",
  analyzerProvider: "провайдер: {value}",
  analyzerBaseUrl: "база URL: {value}",
  analyzerTimeoutLine: "таймаут: {value}",
  analyzerLinkError: "Остання помилка ланки: {error}",
  analyzerStatusOkHelp: "Ланка відповідає; аналізатор використовує її першою в черзі.",
  analyzerStatusPausedHelp: "Ланка тимчасово на паузі після збою або ліміту; аналізатор переходить до наступної.",
  settingsSaving: "Зберігаю…",
  settingsSaved: "Збережено",
  settingsSaveError: "Помилка збереження: {error}",
  settingsMain: "Основне",
  settingsEnabled: "Плагін увімкнено",
  settingsRecall: "Режим recall",
  settingsScopeGlobal: "Глобальна область",
  settingsScopeProject: "Проєктна область",
  settingsProjectId: "ID проєкту",
  settingsDir: "Каталог",
  settingsDb: "Файл бази",
  settingsContext: "Контекст",
  settingsBudget: "Бюджет токенів",
  settingsMaxResults: "Максимум результатів",
  settingsShareMemory: "Частка пам'яті",
  settingsShareKnowledge: "Частка знань",
  settingsShareOriginals: "Частка оригіналів",
  settingsIndexing: "Індексація",
  settingsIndexEnabled: "Увімкнено",
  settingsChunkChars: "Символів у фрагменті",
  settingsMaxMessages: "Повідомлень на сесію",
  settingsBatchSize: "Розмір пакета",
  settingsMaxBatches: "Пакетів за прогін",
  settingsMinMessages: "Мінімум повідомлень",
  settingsMaxMessageChars: "Символів повідомлення",
  settingsFetchOriginals: "Завантажувати оригінали",
  settingsOriginalChars: "Символів оригіналу",
  settingsQuality: "Якість і очищення",
  settingsAutosave: "Автозбереження",
  settingsMinImportance: "Мінімальна важливість",
  settingsDedupe: "Поріг дублювання",
  settingsKeepHistory: "Зберігати історію",
  settingsPruneDays: "Очищати старші за днів",
  settingsPruneImportance: "Важливість для очищення",
  settingsAutoPrune: "Автоочищення",
  settingsPrivacy: "Приватність",
  settingsPrivacyRedact: "Редагувати секрети",
  settingsPrivacySessions: "Виключені сесії",
  settingsPrivacyCategories: "Виключені категорії",
  settingsLogging: "Логування",
  settingsLogLevel: "Рівень",
  settingsLogFile: "Файл",
  settingsLogDaily: "Щоденний файл",
  settingsLogKeep: "Тримати днів",
  settingsLogMaxBytes: "Максимум на файл",
  settingsCategories: "Категорії",
  settingsCatGlobal: "Глобальні",
  settingsCatProject: "Проєктні",
  settingsNote: "Параметри зі списків і перемикачів зберігаються в базі пам'яті та перекривають opencode.json; більшість застосовується одразу, autoPrune — після перезапуску плагіна.",
  settingsSecurityNote: "Значення analyzer.chain та API-ключі навмисно не показуються; дивіться вкладку «Аналізатор».",
  settingsLanguageTitle: "Мова плагіна",
  settingsLanguageDesc: "Мова інтерфейсу цього вікна. Зберігається в налаштуваннях плагіна.",
  settingsLanguageUk: "Українська",
  settingsLanguageEn: "English",
  settingsReset: "Скинути налаштування",
  settingsResetDesc: "Повернути значення з opencode.json і очистити збережені перекриття.",
  settingsResetDone: "Налаштування скинуто до opencode.json",
  helpScopeGlobalSetting: "Дозволити глобальні спогади, спільні для всіх проєктів.",
  helpScopeProjectSetting: "Дозволити спогади, прив'язані до цього проєкту.",
  helpBudget: "Скільки токенів пам'яті максимум додається в системний контекст.",
  helpMaxResults: "Скільки спогадів максимум повертає пошук для контексту.",
  helpIndexingEnabled: "Чи індексувати нові сесії у фоні (L1/L2/L3).",
  helpFetchOriginals: "Чи підтягувати оригінальні фрагменти повідомлень для найкращих знахідок.",
  helpBatchSize: "Скільки повідомлень обробляється за один запит до аналізатора.",
  helpMaxBatches: "Скільки пакетів максимум обробляти за один фоновий прогін.",
  helpAutoSave: "Автоматично зберігати факти, знайдені аналізатором.",
  helpMinImportance: "Факти з меншою важливістю не зберігаються.",
  helpKeepHistory: "Залишати замінені й видалені записи в базі. Вимкнено: старі значення повністю зникають.",
  helpPruneDays: "Очищати невикористані спогади, старші за стільки днів.",
  helpPruneImportance: "Очищати лише спогади з важливістю не вище цієї.",
  helpAutoPrune: "Запускати очищення під час старту плагіна.",
  helpRedact: "Локально приховувати схожі на секрети рядки перед аналізом.",
  helpRecallSetting: "Спосіб отримання пам'яті: tool — memory_search, off — вимкнено, synthetic — автоматичний інжект. Зміна потребує перезавантаження плагіна.",
  helpAboutTitle: "Про вікно",
  helpAboutText: "Це GUI-вікно серверного плагіна opencode-memory. Воно показує статистику, знання, діагностику аналізатора, налаштування, конфлікти, останні спогади, проіндексовані сесії та пошук у пам'яті.",
  helpAboutNote: "Дані читаються й налаштування зберігаються через серверний плагін по RPC (методи overview, memories, updateSettings). Більшість операцій із записами — командами /memory.",
  helpAboutTip: "Підказка: /memory <текст> одразу відкриє вкладку «Пам'ять» із пошуком, /memory stats — «Огляд», /memory analyzer — «Аналізатор», /memory privacy — «Налаштування».",
  helpCommandsTitle: "Команди пам'яті",
  helpRefreshTitle: "Оновлення",
  helpRefreshText: "Кнопка «Оновити» у верхньому рядку перечитує статистику та поточний список пам'яті. Пошук і фільтри у вкладці «Пам'ять» працюють одразу під час введення.",
  cmdMemory: "Огляд і швидка статистика (відкриває це вікно)",
  cmdSearch: "Пошук у глобальній і проєктній пам'яті",
  cmdList: "Список спогадів (--scope, --category, --limit)",
  cmdStats: "Лічильники за областями, статусами й категоріями",
  cmdInspect: "Деталі спогаду, джерело й історія змін",
  cmdAdd: "Зберегти спогад (--scope, --category, --importance, --key)",
  cmdEdit: "Замінити вміст спогаду",
  cmdDelete: "М'яко видалити спогад",
  cmdForget: "Видалити збіги й перестати зберігати їх (пам'ять + індекс)",
  cmdUnforget: "Дозволити знову зберігати забутий термін",
  cmdAnalyzer: "Ланцюжок моделей і стан його здоров'я",
  cmdSessions: "Проіндексовані сесії (L1)",
  cmdTopics: "Рішення й факти з попередніх сесій (L2)",
  cmdReindex: "Переіндексувати поточну сесію або весь проєкт",
  cmdConflicts: "Спогади з однаковим ключем і різним вмістом",
  cmdResolve: "Залишити цей спогад і замінити альтернативи (--keep other)",
  cmdPrune: "Пробний прогін очищення старих невикористаних спогадів (--days, --max-importance, --apply)",
  cmdPrivacy: "Що залишає цей комп'ютер"
};
var en = {
  tabOverview: "Overview",
  tabMemory: "Memory",
  tabAnalyzer: "Analyzer",
  tabSettings: "Settings",
  tabHelp: "Help",
  dialogTitle: "OpenCode Memory",
  dialogDescription: "Long-term memory, analyzer and settings for the opencode-memory plugin",
  closeLabel: "Close",
  sidebarLabel: "Memory",
  commandTitle: "Memory: overview and controls",
  commandDescription: "Open the window with memory statistics, conflicts, analyzer and settings",
  commandGroup: "Plugins",
  refresh: "Refresh",
  refreshing: "Refreshing…",
  refreshed: "Refreshed",
  refreshHelp: "Reload statistics and the memory list from the server",
  yes: "yes",
  no: "no",
  none: "none",
  notAvailable: "—",
  unitMin: "min",
  unitSec: "s",
  unitMs: "ms",
  unitByte: "B",
  unitKB: "KB",
  unitMB: "MB",
  statusActive: "active",
  statusConflicted: "conflict",
  statusSuperseded: "superseded",
  statusDeleted: "deleted",
  scopeGlobal: "global",
  scopeProject: "project",
  recallOff: "off",
  recallTool: "tool",
  recallSynthetic: "synthetic",
  backendOpenAI: "OpenAI-compatible",
  backendOpenCode: "OpenCode",
  category_identity: "identity",
  category_preferences: "preferences",
  category_technical: "technical",
  category_personal: "personal",
  category_goals: "goals",
  category_architecture: "architecture",
  category_technical_decisions: "technical decisions",
  category_dependencies: "dependencies",
  category_configuration: "configuration",
  category_conventions: "conventions",
  category_todo: "TODO",
  category_bugs_solutions: "bugs & solutions",
  category_other: "other",
  serverUnavailable: "The server is unavailable. Open a working OpenCode server and try again.",
  unknownServerError: "Unknown server error",
  rpcMissingSuffix: ". The opencode-memory server plugin did not register the RPC method (check that the server plugin is loaded and enabled).",
  rpcCapabilitySuffix: ". Check the plugin permission and its capability in plugin.toml.",
  errorTitle: "Memory request error",
  retry: "Retry",
  loadingData: "Loading memory data…",
  fatalTitle: "Could not load memory data",
  fatalHint: "This window loads data from the opencode-memory server plugin over RPC. If the plugin is disabled or the server is not running, no data will arrive.",
  tryAgain: "Try again",
  loadingRecords: "Loading records…",
  emptyQuery: "Nothing matches this query.",
  emptyMemory: "There are no memories in this scope and filter yet.",
  noName: "Untitled",
  pluginEnabled: "Plugin enabled",
  pluginDisabled: "Plugin disabled",
  analyzerAllOk: "Analyzer: all {count} links healthy",
  analyzerPaused: "Analyzer: {unhealthy} of {total} paused",
  queuePending: "Write queue: {count}",
  queueEmpty: "Write queue is empty",
  recallChip: "Recall: {value}",
  projectChip: "Project: {value}",
  helpPluginStatus: "Whether the plugin is enabled in configuration (enabled).",
  helpAnalyzerStatus: "The analyzer model fallback chain. A paused link is temporarily skipped after an error or rate limit.",
  helpQueueStatus: "Memory writes waiting to be saved in the background (pending_writes).",
  helpRecall: "How memory reaches the context: off — disabled, tool — memory_search tool, synthetic — automatic injection.",
  helpProject: "The current project id that project-scoped memory belongs to.",
  directory: "Directory",
  dbFile: "Database file",
  dataUpdated: "Data updated",
  lastAnalysis: "Last analysis",
  lastAnalysisNever: "not run yet",
  lastAnalysisError: "Last analysis error: {error}",
  helpLastAnalysis: "When the analyzer last parsed a message successfully.",
  statsBlockTitle: "Current scope: global memory + this project",
  statTotal: "Total records",
  statActive: "Active",
  statConflicted: "Conflicted",
  statSuperseded: "Superseded",
  statDeleted: "Deleted",
  statGlobal: "Global",
  statProject: "Project",
  statCategories: "Categories",
  statTotalHelp: "All records in the current scope (global + this project) with every status.",
  statActiveHelp: "Current facts available for search and context.",
  statConflictedHelp: "Records sharing a key with different content that need resolving.",
  statSupersededHelp: "Older fact versions replaced by a newer value (kept only with quality.keepHistory).",
  statDeletedHelp: "Soft-deleted records (kept only with quality.keepHistory).",
  statGlobalHelp: "Records shared across all projects (excluding deleted).",
  statProjectHelp: "Records that belong only to this project (excluding deleted).",
  statCategoriesHelp: "Number of categories with at least one active record in the current scope.",
  knowledgeTitle: "Knowledge (session index)",
  knowledgeDesc: "Background index of past sessions: summaries, topics and message fragments for searching earlier conversations.",
  knowledgeSessions: "Sessions (scope)",
  knowledgeTopics: "Topics",
  knowledgeChunks: "Fragments",
  knowledgeMessages: "Messages",
  knowledgeSessionsAll: "Sessions (whole database)",
  knowledgeTopicsAll: "Topics (whole database)",
  knowledgeChunksAll: "Fragments (whole database)",
  knowledgeMessagesAll: "Messages (whole database)",
  databaseTitle: "Database",
  databaseDesc: "Internal counters of the SQLite memory database.",
  databaseAnalyzed: "Analyzed",
  databasePending: "Write queue",
  databaseHistory: "Change history",
  databaseForgotten: "Forgotten terms",
  databaseAllTotal: "Total in database",
  databaseAllActive: "Active / conflicted",
  databaseAllScope: "Global / project",
  databaseOldest: "Oldest record",
  databaseNewest: "Newest record",
  categoriesTitle: "Categories",
  categoriesDesc: "Distribution of active memory and allowed categories for each scope.",
  categoriesDistribution: "Distribution of active memory in the current scope",
  categoriesEmpty: "Category distribution is empty.",
  categoriesGlobal: "Global categories",
  categoriesProject: "Project categories",
  recentTitle: "Recent memories ({count})",
  recentEmpty: "No memories yet.",
  conflictsTitle: "Conflicts ({count})",
  conflictsEmpty: "No conflicts.",
  sessionsTitle: "Indexed sessions in the current scope ({count})",
  sessionsEmpty: "No sessions indexed yet.",
  forgottenTitle: "Forgotten terms",
  sessionMessages: "{count} msgs",
  sessionChunks: "{count} frags",
  sessionChild: "child",
  sessionFork: "fork",
  sessionUpdated: "updated: {date}",
  sessionIndexedTo: "indexed through: {value}",
  memoryImportanceShort: "imp. {value}",
  memoryKeyPrefix: "key: {key}",
  memoryUpdated: "updated: {date}",
  memoryUses: "uses: {count}",
  memoryImportance: "importance {value}",
  memoryConfidence: "confidence {value}",
  memoryId: "id: {id}",
  memoryCreated: "created: {date}",
  memoryLastUsed: "last used: {date}",
  memorySession: "session: {id}",
  memoryProject: "project: {id}",
  helpStatusActive: "Current fact: used for search and context.",
  helpStatusConflicted: "Another live record has the same key with different text. Resolve it with /memory resolve <id>.",
  helpStatusSuperseded: "Replaced by a newer version; not used for recall.",
  helpStatusDeleted: "Soft-deleted record.",
  helpScopeGlobal: "Global memory is shared across all projects.",
  helpScopeProject: "Project memory is visible only in this project.",
  searchPlaceholder: "Search memory: text, topic, key…",
  scopeBoth: "All",
  scopeGlobalFilter: "Global",
  scopeProjectFilter: "Project",
  filterStatusLabel: "Status",
  filterAll: "All",
  filterActive: "Active",
  filterConflicted: "Conflicts",
  filterSuperseded: "Superseded",
  memorySummaryQuery: "Query: «{query}»",
  memorySummaryAll: "All records (no search query)",
  memorySummaryCount: "Showing {shown} of {total}",
  pagePrev: "Previous",
  pageNext: "Next",
  pageInfo: "Page {page} of {pages}",
  memoryTabConflictsTitle: "Needs resolution: conflicts ({count})",
  analyzerDiagTitle: "Service diagnostics",
  analyzerAllHealthy: "All chains healthy",
  analyzerSomePaused: "Some chains are paused",
  analyzerQueue: "Queue: {count}",
  analyzerLastRun: "Last analysis: {value}",
  analyzerTimeout: "Timeout (total)",
  analyzerCooldown: "Cooldown after failure",
  analyzerRetries: "Retries",
  analyzerMaxChars: "Max input characters",
  analyzerTimeoutHelp: "How long to wait for the analyzer before trying the next link.",
  analyzerCooldownHelp: "How long a failed or rate-limited link stays paused.",
  analyzerRetriesHelp: "How many times to retry a link before moving on.",
  analyzerMaxCharsHelp: "Maximum text length sent to the analyzer.",
  analyzerLastError: "Last error: {error}",
  analyzerChainTitle: "Analyzer chain ({count} links)",
  analyzerRefresh: "Refresh diagnostics",
  analyzerRefreshing: "Refreshing…",
  analyzerRefreshed: "Refreshed",
  analyzerHealthy: "healthy",
  analyzerPausedLink: "paused",
  analyzerLinkNum: "#{index}",
  analyzerFailures: "failures: {count}",
  analyzerRetryAfter: "retry after {date}",
  analyzerProvider: "provider: {value}",
  analyzerBaseUrl: "base URL: {value}",
  analyzerTimeoutLine: "timeout: {value}",
  analyzerLinkError: "Last link error: {error}",
  analyzerStatusOkHelp: "The link responds; the analyzer uses it first in the chain.",
  analyzerStatusPausedHelp: "The link is temporarily paused after an error or rate limit; the analyzer moves to the next one.",
  settingsSaving: "Saving…",
  settingsSaved: "Saved",
  settingsSaveError: "Could not save: {error}",
  settingsMain: "General",
  settingsEnabled: "Plugin enabled",
  settingsRecall: "Recall mode",
  settingsScopeGlobal: "Global scope",
  settingsScopeProject: "Project scope",
  settingsProjectId: "Project ID",
  settingsDir: "Directory",
  settingsDb: "Database file",
  settingsContext: "Context",
  settingsBudget: "Token budget",
  settingsMaxResults: "Max results",
  settingsShareMemory: "Memory share",
  settingsShareKnowledge: "Knowledge share",
  settingsShareOriginals: "Originals share",
  settingsIndexing: "Indexing",
  settingsIndexEnabled: "Enabled",
  settingsChunkChars: "Characters per fragment",
  settingsMaxMessages: "Messages per session",
  settingsBatchSize: "Batch size",
  settingsMaxBatches: "Batches per run",
  settingsMinMessages: "Minimum messages",
  settingsMaxMessageChars: "Characters per message",
  settingsFetchOriginals: "Fetch originals",
  settingsOriginalChars: "Original excerpt characters",
  settingsQuality: "Quality & cleanup",
  settingsAutosave: "Auto-save",
  settingsMinImportance: "Minimum importance",
  settingsDedupe: "Dedupe threshold",
  settingsKeepHistory: "Keep history",
  settingsPruneDays: "Prune older than (days)",
  settingsPruneImportance: "Prune max importance",
  settingsAutoPrune: "Auto-prune",
  settingsPrivacy: "Privacy",
  settingsPrivacyRedact: "Redact secrets",
  settingsPrivacySessions: "Excluded sessions",
  settingsPrivacyCategories: "Excluded categories",
  settingsLogging: "Logging",
  settingsLogLevel: "Level",
  settingsLogFile: "File",
  settingsLogDaily: "Daily file",
  settingsLogKeep: "Keep days",
  settingsLogMaxBytes: "Max file size",
  settingsCategories: "Categories",
  settingsCatGlobal: "Global",
  settingsCatProject: "Project",
  settingsNote: "Settings edited here are saved in the memory database and override opencode.json; most apply immediately, autoPrune on the next plugin start.",
  settingsSecurityNote: "Analyzer chain entries and API keys are intentionally hidden; see the Analyzer tab.",
  settingsLanguageTitle: "Plugin language",
  settingsLanguageDesc: "Language of this window. Saved in the plugin settings.",
  settingsLanguageUk: "Українська",
  settingsLanguageEn: "English",
  settingsReset: "Reset settings",
  settingsResetDesc: "Restore values from opencode.json and clear saved overrides.",
  settingsResetDone: "Settings reset to opencode.json",
  helpScopeGlobalSetting: "Allow global memories shared across all projects.",
  helpScopeProjectSetting: "Allow memories scoped to this project.",
  helpBudget: "Maximum memory tokens added to the system context.",
  helpMaxResults: "Maximum memories returned by recall for context.",
  helpIndexingEnabled: "Whether new sessions are indexed in the background (L1/L2/L3).",
  helpFetchOriginals: "Whether to fetch original message fragments for the best hits.",
  helpBatchSize: "How many messages are processed per analyzer request.",
  helpMaxBatches: "Maximum batches processed per background run.",
  helpAutoSave: "Automatically save facts extracted by the analyzer.",
  helpMinImportance: "Facts below this importance are not saved.",
  helpKeepHistory: "Keep superseded and deleted rows. Off: old values are removed completely.",
  helpPruneDays: "Prune unused memories older than this many days.",
  helpPruneImportance: "Only prune memories with importance at most this value.",
  helpAutoPrune: "Run pruning when the plugin starts.",
  helpRedact: "Locally redact secret-looking strings before analysis.",
  helpRecallSetting: "How memory is recalled: tool — memory_search, off — disabled, synthetic — automatic injection. Changing it requires reloading the plugin.",
  helpAboutTitle: "About this window",
  helpAboutText: "This is the GUI window of the opencode-memory server plugin. It shows statistics, indexed knowledge, analyzer diagnostics, settings, conflicts, recent memories, indexed sessions and memory search.",
  helpAboutNote: "Data is read and settings are saved through the server plugin over RPC (overview, memories, updateSettings). Most record operations remain /memory commands.",
  helpAboutTip: "Tip: /memory <text> opens the Memory tab with a search, /memory stats opens Overview, /memory analyzer opens Analyzer, /memory privacy opens Settings.",
  helpCommandsTitle: "Memory commands",
  helpRefreshTitle: "Refresh",
  helpRefreshText: "The Refresh button in the toolbar reloads statistics and the current memory list. Search and filters in the Memory tab update live while typing.",
  cmdMemory: "Overview and quick stats (opens this window)",
  cmdSearch: "Search global and project memory",
  cmdList: "List memories (--scope, --category, --limit)",
  cmdStats: "Counters by scope, status and category",
  cmdInspect: "Memory details, source and change history",
  cmdAdd: "Save a memory (--scope, --category, --importance, --key)",
  cmdEdit: "Replace memory content",
  cmdDelete: "Soft-delete a memory",
  cmdForget: "Remove matches and stop storing them (memory + index)",
  cmdUnforget: "Allow a forgotten term to be stored again",
  cmdAnalyzer: "Model chain and its health",
  cmdSessions: "Indexed sessions (L1)",
  cmdTopics: "Decisions and facts from earlier sessions (L2)",
  cmdReindex: "Reindex the current session or the whole project",
  cmdConflicts: "Memories with the same key and different content",
  cmdResolve: "Keep this memory and replace alternatives (--keep other)",
  cmdPrune: "Dry-run cleanup of old unused memories (--days, --max-importance, --apply)",
  cmdPrivacy: "What leaves this computer"
};
var catalogs = { uk, en };
function normalizeLanguage(value) {
  return value === "en" ? "en" : "uk";
}
function translate(language, key, vars) {
  let text = catalogs[language][key] ?? uk[key] ?? key;
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.split("{" + name + "}").join(String(value));
    }
  }
  return text;
}

// gui/init.ts
var PAGE_SIZE = 20;
var TABS = [
  { id: "overview", labelKey: "tabOverview", icon: "brain" },
  { id: "memory", labelKey: "tabMemory", icon: "bullet-list" },
  { id: "analyzer", labelKey: "tabAnalyzer", icon: "clock" },
  { id: "settings", labelKey: "tabSettings", icon: "settings-gear" },
  { id: "help", labelKey: "tabHelp", icon: "outline-list-changelog" }
];
var SCOPE_ITEMS = [
  { id: "both", icon: "bullet-list", labelKey: "scopeBoth" },
  { id: "global", icon: "outline-globe", labelKey: "scopeGlobalFilter" },
  { id: "project", icon: "folder", labelKey: "scopeProjectFilter" }
];
var STATUS_FILTERS = [
  { id: "all", labelKey: "filterAll" },
  { id: "active", labelKey: "filterActive" },
  { id: "conflicted", labelKey: "filterConflicted" },
  { id: "superseded", labelKey: "filterSuperseded" }
];
var CATEGORY_KEYS = {
  identity: "category_identity",
  preferences: "category_preferences",
  technical: "category_technical",
  personal: "category_personal",
  goals: "category_goals",
  architecture: "category_architecture",
  "technical-decisions": "category_technical_decisions",
  dependencies: "category_dependencies",
  configuration: "category_configuration",
  conventions: "category_conventions",
  todo: "category_todo",
  "bugs-solutions": "category_bugs_solutions",
  other: "category_other"
};
var COMMANDS = [
  ["/memory", "cmdMemory"],
  ["/memory search <query>", "cmdSearch"],
  ["/memory list", "cmdList"],
  ["/memory stats", "cmdStats"],
  ["/memory inspect <id>", "cmdInspect"],
  ["/memory add <text>", "cmdAdd"],
  ["/memory edit <id> <text>", "cmdEdit"],
  ["/memory delete <id>", "cmdDelete"],
  ["/memory forget <query>", "cmdForget"],
  ["/memory unforget <term>", "cmdUnforget"],
  ["/memory analyzer", "cmdAnalyzer"],
  ["/memory sessions", "cmdSessions"],
  ["/memory topics <query>", "cmdTopics"],
  ["/memory reindex [id|all]", "cmdReindex"],
  ["/memory conflicts", "cmdConflicts"],
  ["/memory resolve <id>", "cmdResolve"],
  ["/memory prune", "cmdPrune"],
  ["/memory privacy", "cmdPrivacy"]
];
var TONE_BACKGROUND = {
  success: "status-success-bg",
  warning: "status-warning-bg",
  danger: "status-danger-bg",
  accent: "accent-subtle"
};
var TONE_FOREGROUND = {
  success: "status-success",
  warning: "status-warning",
  danger: "status-danger",
  accent: "accent"
};
function pad2(value) {
  return value < 10 ? "0" + String(value) : String(value);
}
function formatDate(timestamp) {
  if (timestamp === null || timestamp === undefined || !Number.isFinite(timestamp))
    return "—";
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime()))
    return "—";
  return pad2(date.getDate()) + "." + pad2(date.getMonth() + 1) + "." + String(date.getFullYear()) + " " + pad2(date.getHours()) + ":" + pad2(date.getMinutes()) + ":" + pad2(date.getSeconds());
}
function formatNumber(value) {
  if (value === null || value === undefined || !Number.isFinite(value))
    return "—";
  const text = String(value);
  const negative = text.startsWith("-");
  const digits = negative ? text.slice(1) : text;
  let out = "";
  for (let i = 0;i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 === 0)
      out += " ";
    out += digits[i];
  }
  return (negative ? "-" : "") + out;
}
function shortId(id) {
  if (!id)
    return "—";
  return id.length > 10 ? id.slice(0, 8) + "…" : id;
}
function errorMessage(error) {
  if (error instanceof Error)
    return error.message;
  return String(error);
}
function normalizeScope(value) {
  return value === "global" || value === "project" ? value : "both";
}
function normalizeStatus(value) {
  return value === "active" || value === "conflicted" || value === "superseded" ? value : "all";
}
var init_default = plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server");
  const Dialog = ctx.GetService("Dialog");
  const Store = ctx.GetService("Store");
  const languageStore = Store.Value("language", null);
  const changed = ctx.CreateSignal();
  const searchEditor = ctx.CreateEditor("");
  const optionUi = ctx.options && ctx.options.ui && typeof ctx.options.ui === "object" ? ctx.options.ui : {};
  let language = normalizeLanguage(languageStore.Get() ?? optionUi.language ?? "uk");
  let activeTab = "overview";
  let overviewState = { tag: "idle", attempt: 0, data: null, error: "" };
  let memoriesState = {
    tag: "idle",
    attempt: 0,
    records: [],
    total: 0,
    error: "",
    query: "",
    scope: "both",
    status: "all",
    page: 0
  };
  let settingsStatus = { kind: "idle", error: "" };
  let settingsToken = 0;
  let sidebarContribution = null;
  let searchTimer = null;
  function t(key, vars) {
    return translate(language, key, vars);
  }
  function formatDuration(ms) {
    if (ms === null || ms === undefined || !Number.isFinite(ms))
      return "—";
    if (ms >= 60000)
      return (ms / 60000).toFixed(1) + " " + t("unitMin");
    if (ms >= 1000)
      return (ms / 1000).toFixed(1) + " " + t("unitSec");
    return String(ms) + " " + t("unitMs");
  }
  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0)
      return "0 " + t("unitByte");
    if (bytes >= 1048576)
      return (bytes / 1048576).toFixed(1) + " " + t("unitMB");
    if (bytes >= 1024)
      return (bytes / 1024).toFixed(1) + " " + t("unitKB");
    return String(bytes) + " " + t("unitByte");
  }
  function formatBool(value) {
    return value ? t("yes") : t("no");
  }
  function formatList(value) {
    if (Array.isArray(value))
      return value.length > 0 ? value.map((item) => String(item)).join(", ") : "—";
    if (value === null || value === undefined)
      return "—";
    if (typeof value === "boolean")
      return formatBool(value);
    if (typeof value === "object") {
      try {
        return JSON.stringify(value);
      } catch {
        return String(value);
      }
    }
    return String(value);
  }
  function recallLabel(value) {
    if (value === "off")
      return t("recallOff");
    if (value === "tool")
      return t("recallTool");
    if (value === "synthetic")
      return t("recallSynthetic");
    return value;
  }
  function categoryLabel(category) {
    const key = CATEGORY_KEYS[category];
    return key ? t(key) : category;
  }
  function statusLabel(status) {
    if (status === "active")
      return t("statusActive");
    if (status === "conflicted")
      return t("statusConflicted");
    if (status === "superseded")
      return t("statusSuperseded");
    if (status === "deleted")
      return t("statusDeleted");
    return status;
  }
  function statusTone(status) {
    if (status === "active")
      return "success";
    if (status === "conflicted")
      return "warning";
    if (status === "deleted")
      return "danger";
    return "accent";
  }
  function statusIcon(status) {
    if (status === "active")
      return "circle-check";
    if (status === "conflicted")
      return "warning";
    if (status === "deleted")
      return "close-small";
    return "clock";
  }
  function statusHelp(status) {
    if (status === "active")
      return t("helpStatusActive");
    if (status === "conflicted")
      return t("helpStatusConflicted");
    if (status === "superseded")
      return t("helpStatusSuperseded");
    if (status === "deleted")
      return t("helpStatusDeleted");
    return "";
  }
  function scopeLabel(scope) {
    return scope === "global" ? t("scopeGlobal") : t("scopeProject");
  }
  function scopeHelp(scope) {
    return scope === "global" ? t("helpScopeGlobal") : t("helpScopeProject");
  }
  function backendLabel(value) {
    return value === "openai-compatible" ? t("backendOpenAI") : t("backendOpenCode");
  }
  function rpcError(res) {
    let detail = res && res.error ? String(res.error) : "";
    const body = res ? res.json : null;
    if (!detail && body && typeof body === "object") {
      const record = body;
      if (record.message)
        detail = String(record.message);
      else if (record.error)
        detail = String(record.error);
    }
    if (!detail && res && res.text)
      detail = String(res.text).slice(0, 300);
    const status = res && res.status > 0 ? "HTTP " + String(res.status) : "";
    let message = status && detail ? status + ": " + detail : status || detail || t("unknownServerError");
    if (res && (res.status === 404 || res.status === 405 || res.status === 501)) {
      message += t("rpcMissingSuffix");
    } else if (/capabilit|permission|forbidden|denied/i.test(message)) {
      message += t("rpcCapabilitySuffix");
    }
    return message;
  }
  function rpcOutput(res) {
    const raw = res.json && typeof res.json === "object" ? res.json : null;
    if (raw && raw.output && typeof raw.output === "object")
      return raw.output;
    return raw;
  }
  function syncLanguageFromOverview(data) {
    const stored = languageStore.Get();
    const serverLanguage = normalizeLanguage(data.config?.ui?.language);
    if (stored === null) {
      if (serverLanguage !== language) {
        language = serverLanguage;
        sidebarContribution?.Refresh();
      }
      languageStore.Set(serverLanguage);
      changed.Fire();
      return;
    }
    const storedLanguage = normalizeLanguage(stored);
    if (storedLanguage !== serverLanguage) {
      persistSettings({ ui: { language: storedLanguage } }, true);
    }
  }
  function loadOverview() {
    const attempt = overviewState.attempt + 1;
    if (!Server.IsLive()) {
      overviewState = {
        tag: "error",
        attempt,
        data: overviewState.data,
        error: t("serverUnavailable")
      };
      changed.Fire();
      return;
    }
    overviewState = { tag: "loading", attempt, data: overviewState.data, error: "" };
    changed.Fire();
    task.spawn(async () => {
      try {
        const res = await Server.RpcAsync("opencode-memory", "overview", {});
        if (overviewState.attempt !== attempt)
          return;
        const output = res.ok ? rpcOutput(res) : null;
        if (res.ok && output && typeof output === "object") {
          const data = output;
          overviewState = { tag: "ready", attempt, data, error: "" };
          syncLanguageFromOverview(data);
        } else {
          overviewState = { tag: "error", attempt, data: overviewState.data, error: rpcError(res) };
        }
      } catch (error) {
        if (overviewState.attempt !== attempt)
          return;
        overviewState = { tag: "error", attempt, data: overviewState.data, error: errorMessage(error) };
      }
      changed.Fire();
    });
  }
  function loadMemories(query, scope, status, page) {
    const nextQuery = (query ?? "").trim();
    const nextScope = normalizeScope(scope);
    const nextStatus = normalizeStatus(status);
    const nextPage = Number.isFinite(page) ? Math.max(0, Math.trunc(page)) : 0;
    const attempt = memoriesState.attempt + 1;
    if (!Server.IsLive()) {
      memoriesState = {
        ...memoriesState,
        tag: "error",
        attempt,
        error: t("serverUnavailable"),
        query: nextQuery,
        scope: nextScope,
        status: nextStatus,
        page: nextPage
      };
      changed.Fire();
      return;
    }
    memoriesState = {
      ...memoriesState,
      tag: "loading",
      attempt,
      error: "",
      query: nextQuery,
      scope: nextScope,
      status: nextStatus,
      page: nextPage
    };
    changed.Fire();
    task.spawn(async () => {
      try {
        const input = {
          scope: nextScope,
          status: nextStatus,
          limit: PAGE_SIZE,
          offset: nextPage * PAGE_SIZE
        };
        if (nextQuery)
          input.query = nextQuery;
        const res = await Server.RpcAsync("opencode-memory", "memories", input);
        if (memoriesState.attempt !== attempt)
          return;
        const json = res.ok ? rpcOutput(res) : null;
        if (res.ok && json && Array.isArray(json.records)) {
          const records = json.records;
          const total = typeof json.total === "number" && Number.isFinite(json.total) ? json.total : records.length;
          memoriesState = {
            tag: "ready",
            attempt,
            records,
            total,
            error: "",
            query: nextQuery,
            scope: nextScope,
            status: nextStatus,
            page: nextPage
          };
        } else {
          memoriesState = {
            ...memoriesState,
            tag: "error",
            attempt,
            error: rpcError(res),
            query: nextQuery,
            scope: nextScope,
            status: nextStatus,
            page: nextPage
          };
        }
      } catch (error) {
        if (memoriesState.attempt !== attempt)
          return;
        memoriesState = {
          ...memoriesState,
          tag: "error",
          attempt,
          error: errorMessage(error),
          query: nextQuery,
          scope: nextScope,
          status: nextStatus,
          page: nextPage
        };
      }
      changed.Fire();
    });
  }
  function persistSettings(patch, quiet) {
    const token = ++settingsToken;
    if (!quiet) {
      settingsStatus = { kind: "saving", error: "" };
      changed.Fire();
    }
    if (!Server.IsLive()) {
      if (!quiet) {
        settingsStatus = { kind: "error", error: t("serverUnavailable") };
        changed.Fire();
      }
      return;
    }
    task.spawn(async () => {
      try {
        const res = await Server.RpcAsync("opencode-memory", "updateSettings", { patch });
        if (token !== settingsToken && quiet)
          return;
        const output = res.ok ? rpcOutput(res) : null;
        if (res.ok && output && output.ok !== false) {
          settingsStatus = { kind: "saved", error: "" };
          changed.Fire();
          if (!quiet)
            loadOverview();
        } else {
          const error = output && output.error ? String(output.error) : rpcError(res);
          settingsStatus = { kind: "error", error };
          changed.Fire();
        }
      } catch (error) {
        settingsStatus = { kind: "error", error: errorMessage(error) };
        changed.Fire();
      }
    });
  }
  function saveSettings(patch) {
    persistSettings(patch, false);
  }
  function resetSettings() {
    const token = ++settingsToken;
    settingsStatus = { kind: "saving", error: "" };
    changed.Fire();
    if (!Server.IsLive()) {
      settingsStatus = { kind: "error", error: t("serverUnavailable") };
      changed.Fire();
      return;
    }
    task.spawn(async () => {
      try {
        const res = await Server.RpcAsync("opencode-memory", "resetSettings", {});
        if (token !== settingsToken)
          return;
        const output = res.ok ? rpcOutput(res) : null;
        if (res.ok && output && output.ok !== false) {
          languageStore.Set(null);
          settingsStatus = { kind: "saved", error: "" };
          changed.Fire();
          loadOverview();
        } else {
          const error = output && output.error ? String(output.error) : rpcError(res);
          settingsStatus = { kind: "error", error };
          changed.Fire();
        }
      } catch (error) {
        settingsStatus = { kind: "error", error: errorMessage(error) };
        changed.Fire();
      }
    });
  }
  function setLanguage(next) {
    if (next === language)
      return;
    language = next;
    languageStore.Set(next);
    changed.Fire();
    sidebarContribution?.Refresh();
    persistSettings({ ui: { language: next } }, true);
  }
  let refreshFeedback = "idle";
  let refreshToken = 0;
  function refreshAll() {
    const token = ++refreshToken;
    refreshFeedback = "busy";
    changed.Fire();
    loadOverview();
    loadMemories(searchEditor.Text(), memoriesState.scope, memoriesState.status, memoriesState.page);
    task.delay(0.7, () => {
      if (refreshToken !== token)
        return;
      refreshFeedback = "done";
      changed.Fire();
      task.delay(1.4, () => {
        if (refreshToken !== token)
          return;
        refreshFeedback = "idle";
        changed.Fire();
      });
    });
  }
  function switchTab(tab) {
    activeTab = tab;
    if (tab === "memory" && memoriesState.tag === "idle") {
      loadMemories(searchEditor.Text(), memoriesState.scope, memoriesState.status, memoriesState.page);
      return;
    }
    changed.Fire();
  }
  function openFromCommand(input) {
    const text = (input ?? "").trim();
    let query = "";
    let scope = memoriesState.scope;
    let status = memoriesState.status;
    if (!text) {
      activeTab = "overview";
      status = "all";
    } else {
      const parts = text.split(/\s+/);
      const command = (parts[0] ?? "").toLowerCase();
      const rest = text.slice((parts[0] ?? "").length).trim();
      if (command === "stats") {
        activeTab = "overview";
      } else if (command === "analyzer") {
        activeTab = "analyzer";
      } else if (command === "privacy" || command === "settings") {
        activeTab = "settings";
      } else if (command === "conflicts") {
        activeTab = "memory";
        status = "conflicted";
        query = "";
        searchEditor.SetText("");
      } else if (command === "list") {
        activeTab = "memory";
        const match = text.match(/--scope(?:=|\s+)(global|project)/i);
        scope = normalizeScope(match ? match[1].toLowerCase() : "both");
        status = "all";
        searchEditor.SetText("");
      } else if (command === "search" || command === "пошук") {
        activeTab = "memory";
        status = "all";
        query = rest;
        searchEditor.SetText(query);
      } else {
        activeTab = "memory";
        status = "all";
        query = text;
        searchEditor.SetText(query);
      }
    }
    if (searchTimer) {
      searchTimer.cancel();
      searchTimer = null;
    }
    memoriesState = { ...memoriesState, scope, status, page: 0 };
    Dialog.Open("overview");
    loadOverview();
    loadMemories(query, scope, status, 0);
  }
  searchEditor.Changed.Connect((text) => {
    if (searchTimer) {
      searchTimer.cancel();
      searchTimer = null;
    }
    if (activeTab !== "memory")
      return;
    searchTimer = task.delay(0.25, () => {
      searchTimer = null;
      loadMemories(text, memoriesState.scope, memoriesState.status, 0);
    });
  });
  function helpIcon(key, text) {
    return ui.row({
      key,
      w: 16,
      h: 16,
      radius: 8,
      fill: "surface-2",
      border: "border-weak",
      align: "center",
      justify: "center",
      shrink: true,
      cursor: "default",
      label: "?",
      help: text,
      helpSide: "top"
    }, [ui.text("?", { key: key + "-mark", size: 10, weight: "semibold", color: "text-weak" })]);
  }
  function labelWithHelp(key, label, help, opts) {
    return ui.row({ key, gap: 4, align: "center", wrap: true, minW: 0 }, [
      ui.text(label, {
        key: key + "-text",
        size: opts && opts.size !== undefined ? opts.size : 11,
        color: opts && opts.color ? opts.color : "text-weak",
        weight: opts && opts.weight ? opts.weight : "regular",
        wrap: true
      }),
      helpIcon(key + "-help", help)
    ]);
  }
  function sectionLabel(key, text, help) {
    if (!help)
      return ui.text(text, { key, size: 12, weight: "semibold", color: "text-weak", tracking: 0.4 });
    return ui.row({ key: key + "-row", gap: 5, align: "center", wrap: true, w: "full" }, [
      ui.text(text, { key, size: 12, weight: "semibold", color: "text-weak", tracking: 0.4 }),
      helpIcon(key + "-help", help)
    ]);
  }
  function cardDescription(key, text) {
    return ui.text(text, { key, size: 11, color: "text-weaker", wrap: true, lineHeight: 16 });
  }
  function badge(key, text, help) {
    return ui.badge({
      key,
      text,
      ...help ? { help, helpSide: "top" } : {}
    });
  }
  function statusChip(key, text, tone, icon, help) {
    return ui.row({
      key,
      gap: 5,
      align: "center",
      px: 8,
      py: 4,
      radius: 999,
      fill: tone ? TONE_BACKGROUND[tone] : "surface-2",
      shrink: true,
      cursor: "default",
      ...help ? { help, helpSide: "top" } : {}
    }, [
      icon ? ui.icon(icon, { key: key + "-icon", size: 13, color: tone ? TONE_FOREGROUND[tone] : "text-weak" }) : null,
      ui.text(text, { key: key + "-text", size: 12, weight: "medium", color: "text-base", noWrap: true })
    ]);
  }
  function chipRow(key, items) {
    if (items.length === 0)
      return ui.text(t("none"), { key: key + "-empty", size: 12, color: "text-weaker" });
    return ui.row({ key, gap: 6, wrap: true, align: "center", w: "full" }, items.map((item, index) => badge(key + "-" + String(index), item)));
  }
  function card(key, children, extra) {
    return ui.col({
      key,
      fill: "surface-1",
      border: "border-weak",
      radius: 10,
      pad: 14,
      gap: 10,
      minW: 0,
      ...extra ?? {}
    }, children);
  }
  function infoRow(key, label, value, mono, clamp, help) {
    const text = formatList(value);
    const labelNode = help ? ui.row({ key: key + "-label-wrap", gap: 4, align: "start", w: 152, shrink: true }, [
      ui.text(label, { key: key + "-label", size: 12, color: "text-weak", wrap: true, shrink: true }),
      helpIcon(key + "-help", help)
    ]) : ui.text(label, { key: key + "-label", size: 12, color: "text-weak", w: 152, shrink: true, wrap: true });
    return ui.row({ key, gap: 12, align: "start", w: "full" }, [
      labelNode,
      ui.text(text, {
        key: key + "-value",
        size: 12,
        color: "text-base",
        grow: 1,
        shrink: true,
        minW: 0,
        wrap: !clamp,
        noWrap: !!clamp,
        truncate: !!clamp,
        mono: !!mono,
        selectable: true,
        help: clamp ? text : undefined
      })
    ]);
  }
  function metricTile(key, label, value, help) {
    return ui.col({ key, fill: "surface-2", radius: 8, pad: 10, gap: 3, minW: 0 }, [
      help ? labelWithHelp(key + "-label-wrap", label, help, { size: 11, color: "text-weak" }) : ui.text(label, { key: key + "-label", size: 11, color: "text-weak", wrap: true }),
      ui.text(value, { key: key + "-value", size: 14, weight: "medium", color: "text-strong", wrap: true })
    ]);
  }
  function statCard(key, label, value, help) {
    return ui.col({ key, fill: "surface-1", border: "border-weak", radius: 10, pad: 12, gap: 4, minW: 0 }, [
      help ? labelWithHelp(key + "-label-wrap", label, help, { size: 11, color: "text-weak" }) : ui.text(label, { key: key + "-label", size: 11, color: "text-weak", wrap: true }),
      ui.metric({
        key: key + "-value",
        value: Number.isFinite(value) ? value : 0,
        text: formatNumber(value),
        size: 24,
        weight: "semibold",
        color: "text-strong"
      })
    ]);
  }
  function settingRow(key, label, help, control, controlW = 168) {
    return ui.row({ key, gap: 12, align: "center", justify: "between", w: "full" }, [
      ui.row({ key: key + "-label-area", gap: 5, align: "center", grow: 1, minW: 0, shrink: true }, [
        ui.text(label, { key: key + "-label", size: 12, color: "text-base", wrap: true, shrink: true }),
        help ? helpIcon(key + "-help", help) : null
      ]),
      ui.row({ key: key + "-control", w: controlW, shrink: true, align: "center", justify: "end" }, [control])
    ]);
  }
  function settingSwitchRow(key, label, help, checked, onChange) {
    return settingRow(key, label, help, ui.switch({ key: key + "-switch", checked, onChange }));
  }
  function settingSelectRow(key, label, help, value, options, onChange) {
    return settingRow(key, label, help, ui.select({ key: key + "-select", value, options, onChange, w: 168 }));
  }
  function settingInfoRow(key, label, value, opts) {
    const text = formatList(value);
    return settingRow(key, label, opts && opts.help ? opts.help : "", ui.text(text, {
      key: key + "-value",
      size: 12,
      color: "text-base",
      mono: !!(opts && opts.mono),
      wrap: false,
      noWrap: true,
      truncate: true,
      w: 168,
      textAlign: "end",
      selectable: true,
      help: text
    }));
  }
  function numberSelectOptions(currentValue, choices) {
    const current = typeof currentValue === "number" && Number.isFinite(currentValue) ? currentValue : null;
    const values = current !== null && choices.indexOf(current) < 0 ? choices.concat(current).sort((a, b) => a - b) : choices;
    return values.map((value) => ({ value: String(value), label: formatNumber(value) }));
  }
  function memoryCompact(record, key) {
    const parts = [];
    if (record.key)
      parts.push(t("memoryKeyPrefix", { key: record.key }));
    parts.push(t("memoryUpdated", { date: formatDate(record.updatedAt) }));
    parts.push(t("memoryUses", { count: record.useCount }));
    return ui.col({ key, fill: "surface-2", radius: 8, pad: 10, gap: 6, minW: 0 }, [
      ui.row({ key: key + "-head", gap: 6, wrap: true, align: "center", w: "full" }, [
        badge(key + "-id", "#" + String(record.id)),
        statusChip(key + "-status", statusLabel(record.status), statusTone(record.status), statusIcon(record.status), statusHelp(record.status)),
        badge(key + "-scope", scopeLabel(record.scope), scopeHelp(record.scope)),
        badge(key + "-category", categoryLabel(record.category)),
        badge(key + "-importance", t("memoryImportanceShort", { value: record.importance }))
      ]),
      ui.text(record.content, {
        key: key + "-content",
        size: 12,
        color: "text-base",
        wrap: true,
        lineHeight: 17,
        selectable: true,
        maxLines: 3,
        truncate: true
      }),
      ui.text(parts.join(" · "), { key: key + "-meta", size: 11, color: "text-weaker", wrap: true })
    ]);
  }
  function memoryCard(record, key) {
    const meta = [];
    meta.push(t("memoryId", { id: record.id }));
    if (record.key)
      meta.push(t("memoryKeyPrefix", { key: record.key }));
    meta.push(t("memoryUpdated", { date: formatDate(record.updatedAt) }));
    meta.push(t("memoryCreated", { date: formatDate(record.createdAt) }));
    meta.push(t("memoryUses", { count: record.useCount }));
    if (record.lastUsedAt)
      meta.push(t("memoryLastUsed", { date: formatDate(record.lastUsedAt) }));
    if (record.sourceSessionId)
      meta.push(t("memorySession", { id: shortId(record.sourceSessionId) }));
    if (record.projectId)
      meta.push(t("memoryProject", { id: shortId(record.projectId) }));
    return ui.col({
      key,
      fill: "surface-1",
      border: "border-weak",
      radius: 10,
      pad: 12,
      gap: 8,
      minW: 0
    }, [
      ui.row({ key: key + "-head", gap: 6, wrap: true, align: "center", w: "full" }, [
        statusChip(key + "-status", statusLabel(record.status), statusTone(record.status), statusIcon(record.status), statusHelp(record.status)),
        badge(key + "-id", "#" + String(record.id)),
        badge(key + "-scope", scopeLabel(record.scope), scopeHelp(record.scope)),
        badge(key + "-category", categoryLabel(record.category)),
        badge(key + "-importance", t("memoryImportance", { value: record.importance })),
        badge(key + "-confidence", t("memoryConfidence", { value: record.confidence }))
      ]),
      ui.text(record.content, {
        key: key + "-content",
        size: 13,
        color: "text-base",
        wrap: true,
        lineHeight: 19,
        selectable: true
      }),
      ui.text(meta.join(" · "), { key: key + "-meta", size: 11, color: "text-weaker", wrap: true, selectable: true })
    ]);
  }
  function errorBox(key, message, retry, view) {
    return ui.col({
      key,
      fill: "status-danger-bg",
      border: "status-danger",
      radius: 10,
      pad: 12,
      gap: 8,
      w: "full"
    }, [
      ui.row({ key: key + "-head", gap: 8, align: "center", wrap: true }, [
        ui.icon("warning", { key: key + "-icon", color: "status-danger" }),
        ui.text(t("errorTitle"), { key: key + "-title", size: 12, weight: "semibold", color: "status-danger" })
      ]),
      ui.text(message, { key: key + "-message", size: 12, color: "text-base", wrap: true, selectable: true }),
      ui.row({ key: key + "-actions", gap: 8 }, [
        ui.button({
          key: key + "-retry",
          text: t("retry"),
          icon: "refresh",
          variant: "outline",
          size: "small",
          onPress: view.Handler(() => retry())
        })
      ])
    ]);
  }
  function renderLoadingState() {
    return ui.col({ key: "memory-loading-state", grow: 1, minH: 260, center: true, gap: 10 }, [
      ui.loader({ key: "memory-loading-spinner" }),
      ui.text(t("loadingData"), { key: "memory-loading-text", size: 13, color: "text-weak" })
    ]);
  }
  function renderErrorState(view, message) {
    return card("memory-fatal-error", [
      ui.row({ key: "memory-fatal-head", gap: 8, align: "center" }, [
        ui.icon("warning", { key: "memory-fatal-icon", color: "status-danger" }),
        ui.text(t("fatalTitle"), {
          key: "memory-fatal-title",
          size: 15,
          weight: "semibold",
          color: "text-strong"
        })
      ]),
      ui.text(message, { key: "memory-fatal-message", size: 12, color: "text-base", wrap: true, selectable: true }),
      ui.text(t("fatalHint"), { key: "memory-fatal-hint", size: 12, color: "text-weak", wrap: true }),
      ui.row({ key: "memory-fatal-actions", gap: 8 }, [
        ui.button({
          key: "memory-fatal-retry",
          text: t("tryAgain"),
          icon: "refresh",
          variant: "primary",
          size: "normal",
          onPress: view.Handler(() => {
            loadOverview();
            loadMemories(searchEditor.Text(), memoriesState.scope, memoriesState.status, memoriesState.page);
          })
        })
      ])
    ]);
  }
  function renderStatusCard(data) {
    const diag = data.diagnostics;
    const unhealthy = diag.analyzer.filter((entry) => !entry.healthy).length;
    return card("status-card", [
      ui.row({ key: "status-badges", gap: 6, wrap: true, align: "center", w: "full" }, [
        statusChip("status-enabled", data.plugin.enabled ? t("pluginEnabled") : t("pluginDisabled"), data.plugin.enabled ? "success" : "danger", data.plugin.enabled ? "circle-check" : "warning", t("helpPluginStatus")),
        statusChip("status-analyzer", unhealthy === 0 ? t("analyzerAllOk", { count: diag.analyzer.length }) : t("analyzerPaused", { unhealthy, total: diag.analyzer.length }), unhealthy === 0 ? "success" : "warning", unhealthy === 0 ? "circle-check" : "warning", t("helpAnalyzerStatus")),
        statusChip("status-queue", diag.queued > 0 ? t("queuePending", { count: diag.queued }) : t("queueEmpty"), diag.queued > 0 ? "warning" : "success", "clock", t("helpQueueStatus")),
        badge("status-recall", t("recallChip", { value: recallLabel(data.plugin.recallStep) }), t("helpRecall")),
        badge("status-project", t("projectChip", { value: data.plugin.projectId ? shortId(data.plugin.projectId) : t("none") }), t("helpProject"))
      ]),
      ui.divider({ key: "status-divider" }),
      infoRow("status-directory", t("directory"), data.plugin.directory, true),
      infoRow("status-db-path", t("dbFile"), data.plugin.databasePath, true),
      infoRow("status-updated", t("dataUpdated"), formatDate(data.generatedAt)),
      infoRow("status-last-analysis", t("lastAnalysis"), data.diagnostics.lastAnalysisAt ? formatDate(data.diagnostics.lastAnalysisAt) : t("lastAnalysisNever"), false, false, t("helpLastAnalysis")),
      diag.lastAnalysisError ? ui.text(t("lastAnalysisError", { error: diag.lastAnalysisError }), {
        key: "status-last-error",
        size: 12,
        color: "status-danger",
        wrap: true,
        selectable: true
      }) : null
    ]);
  }
  function renderOverview(data) {
    const current = data.stats.current;
    const all = data.stats.all;
    const categoryPairs = Object.entries(current.byCategory ?? {}).sort((a, b) => b[1] - a[1]);
    return ui.col({ key: "tab-overview", gap: 14, w: "full" }, [
      renderStatusCard(data),
      ui.col({ key: "overview-stats-block", gap: 8, w: "full" }, [
        sectionLabel("overview-stats-title", t("statsBlockTitle")),
        ui.box({ key: "current-stats", cols: 4, gap: 10, w: "full" }, [
          statCard("stat-total", t("statTotal"), current.total, t("statTotalHelp")),
          statCard("stat-active", t("statActive"), current.active, t("statActiveHelp")),
          statCard("stat-conflicted", t("statConflicted"), current.conflicted, t("statConflictedHelp")),
          statCard("stat-superseded", t("statSuperseded"), current.superseded, t("statSupersededHelp")),
          statCard("stat-deleted", t("statDeleted"), current.deleted, t("statDeletedHelp")),
          statCard("stat-global", t("statGlobal"), current.global, t("statGlobalHelp")),
          statCard("stat-project", t("statProject"), current.project, t("statProjectHelp")),
          statCard("stat-categories", t("statCategories"), categoryPairs.length, t("statCategoriesHelp"))
        ])
      ]),
      ui.box({ key: "overview-two-cols", cols: 2, gap: 12, w: "full" }, [
        card("knowledge-card", [
          sectionLabel("knowledge-title", t("knowledgeTitle")),
          cardDescription("knowledge-desc", t("knowledgeDesc")),
          infoRow("knowledge-cur-sessions", t("knowledgeSessions"), data.knowledge.current.sessions),
          infoRow("knowledge-cur-topics", t("knowledgeTopics"), data.knowledge.current.topics),
          infoRow("knowledge-cur-chunks", t("knowledgeChunks"), data.knowledge.current.chunks),
          infoRow("knowledge-cur-messages", t("knowledgeMessages"), data.knowledge.current.indexedMessages),
          ui.divider({ key: "knowledge-divider" }),
          infoRow("knowledge-all-sessions", t("knowledgeSessionsAll"), data.knowledge.all.sessions),
          infoRow("knowledge-all-topics", t("knowledgeTopicsAll"), data.knowledge.all.topics),
          infoRow("knowledge-all-chunks", t("knowledgeChunksAll"), data.knowledge.all.chunks),
          infoRow("knowledge-all-messages", t("knowledgeMessagesAll"), data.knowledge.all.indexedMessages)
        ]),
        card("database-card", [
          sectionLabel("database-title", t("databaseTitle")),
          cardDescription("database-desc", t("databaseDesc")),
          infoRow("database-analyzed", t("databaseAnalyzed"), data.database.analyzedMessages),
          infoRow("database-pending", t("databasePending"), data.database.pendingWrites),
          infoRow("database-history", t("databaseHistory"), data.database.memoryHistory),
          infoRow("database-forgotten", t("databaseForgotten"), data.database.forgottenTerms),
          ui.divider({ key: "database-divider" }),
          infoRow("database-all-total", t("databaseAllTotal"), all.total),
          infoRow("database-all-active", t("databaseAllActive"), String(all.active) + " / " + String(all.conflicted)),
          infoRow("database-all-scope", t("databaseAllScope"), String(all.global) + " / " + String(all.project)),
          infoRow("database-oldest", t("databaseOldest"), formatDate(current.oldest)),
          infoRow("database-newest", t("databaseNewest"), formatDate(current.newest))
        ])
      ]),
      card("categories-card", [
        sectionLabel("categories-title", t("categoriesTitle")),
        cardDescription("categories-desc", t("categoriesDesc")),
        categoryPairs.length > 0 ? ui.col({ key: "categories-chips", gap: 6, w: "full" }, [
          ui.text(t("categoriesDistribution"), {
            key: "categories-note",
            size: 11,
            color: "text-weaker"
          }),
          chipRow("categories-distribution-chips", categoryPairs.map(([name, count]) => categoryLabel(name) + " · " + String(count)))
        ]) : ui.text(t("categoriesEmpty"), { key: "categories-empty", size: 12, color: "text-weak" }),
        ui.divider({ key: "categories-divider" }),
        ui.col({ key: "categories-global-block", gap: 6, w: "full" }, [
          ui.text(t("categoriesGlobal"), { key: "categories-global-label", size: 11, color: "text-weak" }),
          chipRow("categories-global-chips", data.categories.global.map((entry) => categoryLabel(entry)))
        ]),
        ui.col({ key: "categories-project-block", gap: 6, w: "full" }, [
          ui.text(t("categoriesProject"), { key: "categories-project-label", size: 11, color: "text-weak" }),
          chipRow("categories-project-chips", data.categories.project.map((entry) => categoryLabel(entry)))
        ])
      ]),
      card("recent-card", [
        sectionLabel("recent-title", t("recentTitle", { count: data.recent.length })),
        data.recent.length > 0 ? ui.col({ key: "recent-list", gap: 8, w: "full" }, data.recent.map((record) => memoryCompact(record, "recent-" + record.id))) : ui.text(t("recentEmpty"), { key: "recent-empty", size: 12, color: "text-weak" })
      ]),
      card("conflicts-card", [
        sectionLabel("conflicts-title", t("conflictsTitle", { count: data.conflicts.length })),
        data.conflicts.length > 0 ? ui.col({ key: "conflicts-list", gap: 8, w: "full" }, data.conflicts.map((record) => memoryCompact(record, "conflict-" + record.id))) : ui.text(t("conflictsEmpty"), { key: "conflicts-empty", size: 12, color: "text-weak" })
      ]),
      card("sessions-card", [
        sectionLabel("sessions-title", t("sessionsTitle", { count: data.sessions.length })),
        data.sessions.length > 0 ? ui.col({ key: "sessions-list", gap: 8, w: "full" }, data.sessions.map((session) => renderSessionRow(session))) : ui.text(t("sessionsEmpty"), { key: "sessions-empty", size: 12, color: "text-weak" }),
        ui.divider({ key: "sessions-divider" }),
        ui.col({ key: "forgotten-block", gap: 6, w: "full" }, [
          ui.text(t("forgottenTitle"), { key: "forgotten-label", size: 11, color: "text-weak" }),
          chipRow("forgotten-chips", data.forgottenTerms)
        ])
      ])
    ]);
  }
  function renderSessionRow(session) {
    const key = "session-" + session.sessionId;
    const meta = t("sessionUpdated", { date: formatDate(session.updatedAt) }) + (session.indexedThrough ? " · " + t("sessionIndexedTo", { value: session.indexedThrough }) : "");
    return ui.col({ key, fill: "surface-2", radius: 8, pad: 10, gap: 5, minW: 0 }, [
      ui.row({ key: key + "-head", gap: 6, wrap: true, align: "center", w: "full" }, [
        ui.text(session.title || t("noName"), {
          key: key + "-title",
          size: 13,
          weight: "medium",
          color: "text-strong",
          wrap: true,
          grow: 1,
          minW: 0
        }),
        badge(key + "-id", shortId(session.sessionId))
      ]),
      ui.row({ key: key + "-meta", gap: 6, wrap: true, align: "center", w: "full" }, [
        badge(key + "-messages", t("sessionMessages", { count: session.messageCount })),
        badge(key + "-chunks", t("sessionChunks", { count: session.chunkCount })),
        session.parentId ? badge(key + "-child", t("sessionChild")) : null,
        session.forkOf ? badge(key + "-fork", t("sessionFork")) : null,
        ui.text(meta, { key: key + "-time", size: 11, color: "text-weaker", wrap: true })
      ]),
      session.topics ? ui.text(session.topics, {
        key: key + "-topics",
        size: 11,
        color: "text-weak",
        wrap: true,
        maxLines: 2,
        truncate: true
      }) : null
    ]);
  }
  function renderMemoryTab(view, data) {
    const state = memoriesState;
    const conflicts = data?.conflicts ?? [];
    const loading = state.tag === "loading";
    const initialLoading = state.tag === "idle" || loading && state.records.length === 0;
    const totalPages = Math.max(1, Math.ceil(state.total / PAGE_SIZE));
    return ui.col({ key: "tab-memory", gap: 12, w: "full" }, [
      card("memory-search-card", [
        ui.row({ key: "memory-search-row", gap: 8, align: "center", wrap: true, w: "full" }, [
          ui.field({
            key: "memory-search-field",
            editor: searchEditor,
            placeholder: t("searchPlaceholder"),
            grow: 1,
            minW: 260,
            size: "normal",
            onSubmit: view.Handler((event) => {
              if (searchTimer) {
                searchTimer.cancel();
                searchTimer = null;
              }
              loadMemories(event.text ?? searchEditor.Text(), memoriesState.scope, memoriesState.status, 0);
            })
          }),
          ui.row({
            key: "memory-scope-seg",
            gap: 2,
            align: "center",
            fill: "surface-1",
            border: "border-weak",
            radius: 10,
            pad: 3
          }, SCOPE_ITEMS.map((item) => ui.button({
            key: "memory-scope-btn-" + item.id,
            text: t(item.labelKey),
            icon: item.icon,
            variant: state.scope === item.id ? "contrast" : "ghost",
            size: "small",
            pressed: state.scope === item.id,
            onPress: view.Handler(() => loadMemories(searchEditor.Text(), item.id, memoriesState.status, 0))
          })))
        ]),
        ui.row({ key: "memory-status-row", gap: 8, align: "center", wrap: true, w: "full" }, [
          ui.text(t("filterStatusLabel"), { key: "memory-status-label", size: 11, color: "text-weak" }),
          ui.row({
            key: "memory-status-seg",
            gap: 2,
            align: "center",
            wrap: true,
            fill: "surface-1",
            border: "border-weak",
            radius: 10,
            pad: 3
          }, STATUS_FILTERS.map((item) => ui.button({
            key: "memory-status-btn-" + item.id,
            text: t(item.labelKey),
            variant: state.status === item.id ? "contrast" : "ghost",
            size: "small",
            pressed: state.status === item.id,
            onPress: view.Handler(() => loadMemories(searchEditor.Text(), memoriesState.scope, item.id, 0))
          })))
        ]),
        ui.row({ key: "memory-summary-row", gap: 8, align: "center", wrap: true, w: "full" }, [
          ui.text(state.query ? t("memorySummaryQuery", { query: state.query }) : t("memorySummaryAll"), {
            key: "memory-summary-query",
            size: 12,
            color: "text-weak",
            grow: 1,
            wrap: true
          }),
          ui.badge({
            key: "memory-summary-count",
            text: t("memorySummaryCount", { shown: state.records.length, total: state.total })
          })
        ])
      ]),
      state.error ? errorBox("memory-list-error", state.error, () => loadMemories(memoriesState.query, memoriesState.scope, memoriesState.status, memoriesState.page), view) : null,
      initialLoading ? ui.col({ key: "memory-list-loading", center: true, pad: 28, gap: 10 }, [
        ui.loader({ key: "memory-list-spinner" }),
        ui.text(t("loadingRecords"), { key: "memory-list-loading-text", size: 12, color: "text-weak" })
      ]) : state.records.length === 0 ? ui.box({
        key: "memory-list-empty",
        fill: "surface-1",
        border: "border-weak",
        radius: 10,
        pad: 24,
        center: true,
        w: "full"
      }, [
        ui.text(state.query ? t("emptyQuery") : t("emptyMemory"), {
          key: "memory-list-empty-text",
          size: 13,
          color: "text-weak",
          wrap: true
        })
      ]) : ui.col({ key: "memory-records", gap: 10, w: "full" }, state.records.map((record) => memoryCard(record, "memory-record-" + record.id))),
      state.total > PAGE_SIZE ? ui.row({ key: "memory-pagination", gap: 8, align: "center", justify: "between", wrap: true, w: "full" }, [
        ui.button({
          key: "memory-page-prev",
          text: t("pagePrev"),
          variant: "outline",
          size: "small",
          disabled: state.page <= 0,
          onPress: view.Handler(() => loadMemories(searchEditor.Text(), memoriesState.scope, memoriesState.status, memoriesState.page - 1))
        }),
        ui.text(t("pageInfo", { page: state.page + 1, pages: totalPages }), {
          key: "memory-page-info",
          size: 12,
          color: "text-weak"
        }),
        ui.button({
          key: "memory-page-next",
          text: t("pageNext"),
          variant: "outline",
          size: "small",
          disabled: (state.page + 1) * PAGE_SIZE >= state.total,
          onPress: view.Handler(() => loadMemories(searchEditor.Text(), memoriesState.scope, memoriesState.status, memoriesState.page + 1))
        })
      ]) : null,
      conflicts.length > 0 && !state.query && state.status === "all" ? card("memory-tab-conflicts", [
        sectionLabel("memory-tab-conflicts-title", t("memoryTabConflictsTitle", { count: conflicts.length })),
        ui.col({ key: "memory-tab-conflicts-list", gap: 8, w: "full" }, conflicts.map((record) => memoryCompact(record, "memory-tab-conflict-" + record.id)))
      ]) : null
    ]);
  }
  function renderAnalyzerTab(view, data) {
    const diag = data.diagnostics;
    const loading = overviewState.tag === "loading" || refreshFeedback === "busy";
    const allHealthy = diag.analyzer.every((entry) => entry.healthy);
    const statusByIndex = new Map;
    for (const status of diag.analyzer)
      statusByIndex.set(status.index, status);
    return ui.col({ key: "tab-analyzer", gap: 12, w: "full" }, [
      card("analyzer-diag-card", [
        sectionLabel("analyzer-diag-title", t("analyzerDiagTitle")),
        ui.row({ key: "analyzer-diag-badges", gap: 6, wrap: true, align: "center", w: "full" }, [
          statusChip("analyzer-diag-health", allHealthy ? t("analyzerAllHealthy") : t("analyzerSomePaused"), allHealthy ? "success" : "warning", allHealthy ? "circle-check" : "warning", t("helpAnalyzerStatus")),
          badge("analyzer-diag-queued", t("analyzerQueue", { count: diag.queued }), t("helpQueueStatus")),
          badge("analyzer-diag-last", t("analyzerLastRun", {
            value: diag.lastAnalysisAt ? formatDate(diag.lastAnalysisAt) : "—"
          }), t("helpLastAnalysis"))
        ]),
        ui.box({ key: "analyzer-diag-metrics", cols: 2, gap: 8, w: "full" }, [
          metricTile("analyzer-diag-timeout", t("analyzerTimeout"), formatDuration(data.analyzer.timeoutMs), t("analyzerTimeoutHelp")),
          metricTile("analyzer-diag-cooldown", t("analyzerCooldown"), formatDuration(data.analyzer.cooldownMs), t("analyzerCooldownHelp")),
          metricTile("analyzer-diag-retries", t("analyzerRetries"), String(data.analyzer.maxRetries), t("analyzerRetriesHelp")),
          metricTile("analyzer-diag-maxchars", t("analyzerMaxChars"), String(data.analyzer.maxInputChars), t("analyzerMaxCharsHelp"))
        ]),
        diag.lastAnalysisError ? ui.text(t("analyzerLastError", { error: diag.lastAnalysisError }), {
          key: "analyzer-diag-last-error",
          size: 12,
          color: "status-danger",
          wrap: true,
          selectable: true
        }) : null
      ]),
      ui.row({ key: "analyzer-chain-head", w: "full", justify: "between", align: "center", gap: 8, wrap: true }, [
        sectionLabel("analyzer-chain-title", t("analyzerChainTitle", { count: data.analyzer.chain.length })),
        ui.button({
          key: "analyzer-refresh",
          text: loading ? t("analyzerRefreshing") : refreshFeedback === "done" ? t("analyzerRefreshed") : t("analyzerRefresh"),
          icon: refreshFeedback === "done" ? "circle-check" : "refresh",
          variant: "outline",
          size: "small",
          loading,
          onPress: view.Handler(() => refreshAll())
        })
      ]),
      ui.col({ key: "analyzer-chain", gap: 10, w: "full" }, data.analyzer.chain.map((link, position) => {
        const status = statusByIndex.get(position) ?? statusByIndex.get(link.index);
        const healthy = !status || status.healthy;
        const key = "analyzer-link-" + String(link.index);
        return card(key, [
          ui.row({ key: key + "-head", gap: 6, wrap: true, align: "center", w: "full" }, [
            badge(key + "-num", t("analyzerLinkNum", { index: link.index })),
            statusChip(key + "-status", healthy ? t("analyzerHealthy") : t("analyzerPausedLink"), healthy ? "success" : "warning", healthy ? "circle-check" : "clock", healthy ? t("analyzerStatusOkHelp") : t("analyzerStatusPausedHelp")),
            badge(key + "-backend", backendLabel(link.backend)),
            badge(key + "-model", link.model),
            status && status.failures > 0 ? badge(key + "-failures", t("analyzerFailures", { count: status.failures })) : null,
            status && status.retryAt ? badge(key + "-retry", t("analyzerRetryAfter", { date: formatDate(status.retryAt) })) : null
          ]),
          ui.row({ key: key + "-details", gap: 12, wrap: true, w: "full" }, [
            ui.text(link.provider ? t("analyzerProvider", { value: link.provider }) : t("analyzerBaseUrl", { value: link.baseUrl ?? "—" }), {
              key: key + "-endpoint",
              size: 12,
              color: "text-weak",
              wrap: true,
              selectable: true,
              grow: 1,
              minW: 0
            }),
            ui.text(t("analyzerTimeoutLine", { value: formatDuration(link.timeoutMs) }), {
              key: key + "-timeout",
              size: 12,
              color: "text-weak"
            })
          ]),
          status && status.lastError ? ui.text(t("analyzerLinkError", { error: status.lastError }), {
            key: key + "-error",
            size: 12,
            color: "status-danger",
            wrap: true,
            selectable: true
          }) : null
        ], { pad: 12 });
      }))
    ]);
  }
  function settingsStatusRow() {
    if (settingsStatus.kind === "idle")
      return null;
    const text = settingsStatus.kind === "saving" ? t("settingsSaving") : settingsStatus.kind === "saved" ? t("settingsSaved") : t("settingsSaveError", { error: settingsStatus.error });
    return ui.row({ key: "settings-status", gap: 6, align: "center", w: "full" }, [
      ui.icon(settingsStatus.kind === "error" ? "warning" : settingsStatus.kind === "saved" ? "circle-check" : "clock", {
        key: "settings-status-icon",
        color: settingsStatus.kind === "error" ? "status-danger" : settingsStatus.kind === "saved" ? "status-success" : "text-weak"
      }),
      ui.text(text, {
        key: "settings-status-text",
        size: 12,
        color: settingsStatus.kind === "error" ? "status-danger" : "text-weak",
        wrap: true
      })
    ]);
  }
  function renderSettingsTab(view, data) {
    const cfg = data.config;
    const uiCfg = cfg.ui ?? { recallStep: data.plugin.recallStep, language };
    const context = cfg.context ?? {};
    const indexing = cfg.indexing ?? {};
    const quality = cfg.quality ?? {};
    const privacy = cfg.privacy ?? {};
    const shares = context.shares ?? {};
    const update = (patch) => saveSettings(patch);
    return ui.col({ key: "tab-settings", gap: 12, w: "full" }, [
      settingsStatusRow(),
      ui.box({ key: "settings-two-cols", cols: 2, gap: 12, w: "full" }, [
        card("settings-main", [
          sectionLabel("settings-main-title", t("settingsMain")),
          settingInfoRow("settings-enabled", t("settingsEnabled"), formatBool(data.plugin.enabled)),
          settingInfoRow("settings-recall", t("settingsRecall"), recallLabel(uiCfg.recallStep), {
            help: t("helpRecallSetting")
          }),
          settingSwitchRow("settings-scope-global", t("settingsScopeGlobal"), t("helpScopeGlobalSetting"), !!cfg.scopes?.global, view.Handler((event) => update({ scopes: { global: !!event.checked } }))),
          settingSwitchRow("settings-scope-project", t("settingsScopeProject"), t("helpScopeProjectSetting"), !!cfg.scopes?.project, view.Handler((event) => update({ scopes: { project: !!event.checked } }))),
          settingInfoRow("settings-project-id", t("settingsProjectId"), data.plugin.projectId ?? "—", { mono: true }),
          settingInfoRow("settings-dir", t("settingsDir"), data.plugin.directory, { mono: true }),
          settingInfoRow("settings-db", t("settingsDb"), data.plugin.databasePath, { mono: true })
        ]),
        card("settings-context", [
          sectionLabel("settings-context-title", t("settingsContext")),
          settingSelectRow("settings-budget", t("settingsBudget"), t("helpBudget"), String(context.budgetTokens ?? ""), numberSelectOptions(context.budgetTokens, [1000, 2000, 4000, 8000]), view.Handler((event) => update({ context: { budgetTokens: Number(event.value) } }))),
          settingSelectRow("settings-max-results", t("settingsMaxResults"), t("helpMaxResults"), String(context.maxResults ?? ""), numberSelectOptions(context.maxResults, [4, 8, 12, 20]), view.Handler((event) => update({ context: { maxResults: Number(event.value) } }))),
          settingInfoRow("settings-share-memory", t("settingsShareMemory"), shares.memory),
          settingInfoRow("settings-share-knowledge", t("settingsShareKnowledge"), shares.knowledge),
          settingInfoRow("settings-share-originals", t("settingsShareOriginals"), shares.originals)
        ]),
        card("settings-indexing", [
          sectionLabel("settings-indexing-title", t("settingsIndexing")),
          settingSwitchRow("settings-index-enabled", t("settingsIndexEnabled"), t("helpIndexingEnabled"), !!indexing.enabled, view.Handler((event) => update({ indexing: { enabled: !!event.checked } }))),
          settingInfoRow("settings-chunk-chars", t("settingsChunkChars"), indexing.chunkChars),
          settingInfoRow("settings-max-messages", t("settingsMaxMessages"), indexing.maxMessagesPerSession),
          settingSelectRow("settings-batch-size", t("settingsBatchSize"), t("helpBatchSize"), String(indexing.batchSize ?? ""), numberSelectOptions(indexing.batchSize, [1, 4, 8, 16]), view.Handler((event) => update({ indexing: { batchSize: Number(event.value) } }))),
          settingSelectRow("settings-max-batches", t("settingsMaxBatches"), t("helpMaxBatches"), String(indexing.maxBatchesPerRun ?? ""), numberSelectOptions(indexing.maxBatchesPerRun, [1, 2, 4, 8]), view.Handler((event) => update({ indexing: { maxBatchesPerRun: Number(event.value) } }))),
          settingInfoRow("settings-min-messages", t("settingsMinMessages"), indexing.minMessages),
          settingInfoRow("settings-max-message-chars", t("settingsMaxMessageChars"), indexing.maxCharsPerMessage),
          settingSwitchRow("settings-fetch-originals", t("settingsFetchOriginals"), t("helpFetchOriginals"), !!indexing.fetchOriginals, view.Handler((event) => update({ indexing: { fetchOriginals: !!event.checked } }))),
          settingInfoRow("settings-original-chars", t("settingsOriginalChars"), indexing.originalChars)
        ]),
        card("settings-quality", [
          sectionLabel("settings-quality-title", t("settingsQuality")),
          settingSwitchRow("settings-autosave", t("settingsAutosave"), t("helpAutoSave"), !!quality.autoSave, view.Handler((event) => update({ quality: { autoSave: !!event.checked } }))),
          settingSelectRow("settings-min-importance", t("settingsMinImportance"), t("helpMinImportance"), String(quality.minImportance ?? ""), numberSelectOptions(quality.minImportance, [1, 2, 3, 4, 5]), view.Handler((event) => update({ quality: { minImportance: Number(event.value) } }))),
          settingInfoRow("settings-dedupe", t("settingsDedupe"), quality.dedupeThreshold),
          settingSwitchRow("settings-keep-history", t("settingsKeepHistory"), t("helpKeepHistory"), !!quality.keepHistory, view.Handler((event) => update({ quality: { keepHistory: !!event.checked } }))),
          settingSelectRow("settings-prune-days", t("settingsPruneDays"), t("helpPruneDays"), String(quality.pruneAfterDays ?? ""), numberSelectOptions(quality.pruneAfterDays, [30, 60, 90, 180, 365]), view.Handler((event) => update({ quality: { pruneAfterDays: Number(event.value) } }))),
          settingSelectRow("settings-prune-importance", t("settingsPruneImportance"), t("helpPruneImportance"), String(quality.pruneMaxImportance ?? ""), numberSelectOptions(quality.pruneMaxImportance, [1, 2, 3, 4, 5]), view.Handler((event) => update({ quality: { pruneMaxImportance: Number(event.value) } }))),
          settingSwitchRow("settings-auto-prune", t("settingsAutoPrune"), t("helpAutoPrune"), !!quality.autoPrune, view.Handler((event) => update({ quality: { autoPrune: !!event.checked } })))
        ])
      ]),
      ui.box({ key: "settings-bottom-cols", cols: 2, gap: 12, w: "full" }, [
        card("settings-privacy", [
          sectionLabel("settings-privacy-title", t("settingsPrivacy")),
          settingSwitchRow("settings-privacy-redact", t("settingsPrivacyRedact"), t("helpRedact"), !!privacy.redact, view.Handler((event) => update({ privacy: { redact: !!event.checked } }))),
          settingInfoRow("settings-privacy-sessions", t("settingsPrivacySessions"), formatList(privacy.excludedSessions), { mono: true }),
          settingInfoRow("settings-privacy-categories", t("settingsPrivacyCategories"), formatList(privacy.excludedCategories)),
          ui.text(t("settingsNote"), {
            key: "settings-privacy-note",
            size: 11,
            color: "text-weaker",
            wrap: true
          })
        ]),
        card("settings-logging", [
          sectionLabel("settings-logging-title", t("settingsLogging")),
          settingInfoRow("settings-log-level", t("settingsLogLevel"), cfg.logging?.level ?? "—"),
          settingInfoRow("settings-log-file", t("settingsLogFile"), cfg.logging?.file ?? t("none"), { mono: true }),
          settingInfoRow("settings-log-daily", t("settingsLogDaily"), formatBool(cfg.logging?.daily)),
          settingInfoRow("settings-log-keep", t("settingsLogKeep"), cfg.logging?.keepDays ?? 0),
          settingInfoRow("settings-log-max-bytes", t("settingsLogMaxBytes"), formatBytes(Number(cfg.logging?.maxFileBytes ?? 0)))
        ])
      ]),
      card("settings-categories", [
        sectionLabel("settings-categories-title", t("settingsCategories")),
        infoRow("settings-cat-global", t("settingsCatGlobal"), data.categories.global.map((entry) => entry + " (" + categoryLabel(entry) + ")").join(", ")),
        infoRow("settings-cat-project", t("settingsCatProject"), data.categories.project.map((entry) => entry + " (" + categoryLabel(entry) + ")").join(", ")),
        ui.text(t("settingsSecurityNote"), {
          key: "settings-security-note",
          size: 11,
          color: "text-weaker",
          wrap: true
        })
      ]),
      card("settings-reset", [
        sectionLabel("settings-reset-title", t("settingsReset")),
        ui.text(t("settingsResetDesc"), {
          key: "settings-reset-desc",
          size: 11,
          color: "text-weaker",
          wrap: true
        }),
        ui.row({ key: "settings-reset-actions", gap: 8, align: "center", wrap: true }, [
          ui.button({
            key: "settings-reset-btn",
            text: t("settingsReset"),
            icon: "refresh",
            variant: "outline",
            size: "small",
            onPress: view.Handler(() => resetSettings())
          })
        ])
      ]),
      card("settings-language", [
        sectionLabel("settings-language-title", t("settingsLanguageTitle")),
        ui.text(t("settingsLanguageDesc"), {
          key: "settings-language-desc",
          size: 11,
          color: "text-weaker",
          wrap: true
        }),
        ui.row({ key: "settings-language-buttons", gap: 8, align: "center", wrap: true }, [
          ui.button({
            key: "settings-lang-uk",
            text: t("settingsLanguageUk"),
            variant: language === "uk" ? "contrast" : "ghost",
            size: "small",
            pressed: language === "uk",
            onPress: view.Handler(() => setLanguage("uk"))
          }),
          ui.button({
            key: "settings-lang-en",
            text: t("settingsLanguageEn"),
            variant: language === "en" ? "contrast" : "ghost",
            size: "small",
            pressed: language === "en",
            onPress: view.Handler(() => setLanguage("en"))
          })
        ])
      ])
    ]);
  }
  function renderHelpTab() {
    return ui.col({ key: "tab-help", gap: 12, w: "full" }, [
      card("help-about", [
        sectionLabel("help-about-title", t("helpAboutTitle")),
        ui.text(t("helpAboutText"), { key: "help-about-text", size: 13, color: "text-base", wrap: true, lineHeight: 19 }),
        ui.text(t("helpAboutNote"), { key: "help-about-note", size: 12, color: "text-weak", wrap: true, lineHeight: 18 }),
        ui.text(t("helpAboutTip"), { key: "help-about-tip", size: 12, color: "text-weak", wrap: true, lineHeight: 18 })
      ]),
      card("help-commands", [
        sectionLabel("help-commands-title", t("helpCommandsTitle")),
        ui.col({ key: "help-commands-list", gap: 6, w: "full" }, COMMANDS.map((command, index) => {
          const key = "help-command-" + String(index);
          return ui.row({ key, fill: "surface-2", radius: 8, pad: 10, gap: 12, align: "start", w: "full" }, [
            ui.text(command[0], {
              key: key + "-cmd",
              size: 12,
              color: "text-strong",
              mono: true,
              selectable: true,
              wrap: true,
              w: 220,
              shrink: true
            }),
            ui.text(t(command[1]), { key: key + "-desc", size: 12, color: "text-weak", wrap: true, grow: 1, minW: 0 })
          ]);
        }))
      ]),
      card("help-refresh", [
        sectionLabel("help-refresh-title", t("helpRefreshTitle")),
        ui.text(t("helpRefreshText"), { key: "help-refresh-text", size: 12, color: "text-base", wrap: true })
      ])
    ]);
  }
  function renderToolbar(view) {
    const loading = overviewState.tag === "loading" || refreshFeedback === "busy";
    return ui.row({
      key: "memory-toolbar",
      px: 16,
      pt: 4,
      pb: 12,
      gap: 12,
      align: "center",
      justify: "between",
      wrap: true,
      shrink: true,
      w: "full"
    }, [
      ui.row({
        key: "memory-tabs",
        gap: 2,
        align: "center",
        wrap: true,
        fill: "surface-1",
        border: "border-weak",
        radius: 10,
        pad: 3
      }, TABS.map((tab) => ui.button({
        key: "memory-tab-btn-" + tab.id,
        text: t(tab.labelKey),
        icon: tab.icon,
        variant: activeTab === tab.id ? "contrast" : "ghost",
        size: "small",
        pressed: activeTab === tab.id,
        onPress: view.Handler(() => switchTab(tab.id))
      }))),
      ui.button({
        key: "memory-refresh-btn",
        text: loading ? t("refreshing") : refreshFeedback === "done" ? t("refreshed") : t("refresh"),
        icon: refreshFeedback === "done" ? "circle-check" : "refresh",
        variant: "outline",
        size: "small",
        loading,
        help: t("refreshHelp"),
        onPress: view.Handler(() => refreshAll())
      })
    ]);
  }
  function renderDialogBody(view) {
    const state = overviewState;
    if (!state.data) {
      if (state.tag === "error")
        return renderErrorState(view, state.error);
      return renderLoadingState();
    }
    const data = state.data;
    const refreshError = state.tag === "error" ? errorBox("overview-refresh-error", state.error, () => loadOverview(), view) : null;
    const content = activeTab === "overview" ? renderOverview(data) : activeTab === "memory" ? renderMemoryTab(view, data) : activeTab === "analyzer" ? renderAnalyzerTab(view, data) : activeTab === "settings" ? renderSettingsTab(view, data) : renderHelpTab();
    return ui.col({ key: "memory-tab-wrap-" + activeTab, gap: 12, w: "full" }, [refreshError, content]);
  }
  function renderDialog(view) {
    return ui.frame({
      key: "memory-dialog-root",
      direction: "col",
      w: "full",
      h: "full",
      gap: 0,
      focusReturn: "memory-dialog-trigger"
    }, [
      ui.dialogHeader({
        key: "memory-dialog-header",
        title: t("dialogTitle"),
        description: t("dialogDescription"),
        closeLabel: t("closeLabel")
      }),
      renderToolbar(view),
      ui.divider({ key: "memory-toolbar-divider" }),
      ui.col({
        key: "memory-dialog-body",
        grow: 1,
        minH: 0,
        shrink: true,
        scrollY: true,
        px: 16,
        pt: 14,
        pb: 16,
        gap: 14,
        w: "full"
      }, [renderDialogBody(view)])
    ]);
  }
  ctx.AddDialog({
    id: "overview",
    title: t("dialogTitle"),
    size: "x-large",
    render: (view) => view.Memo("memory-dialog-root", changed.Version(), () => renderDialog(view))
  });
  ctx.AddCommand({
    id: "memory",
    title: t("commandTitle"),
    description: t("commandDescription"),
    keywords: "memory пам'ять stats статистика analyzer аналізатор sessions сесії conflicts конфлікти",
    group: t("commandGroup"),
    slash: { name: "memory", arguments: true },
    run: (input) => openFromCommand(input ?? "")
  });
  sidebarContribution = ctx.AddSlot({
    id: "memory-sidebar",
    at: "sidebar.section",
    order: 1,
    render: (view) => ui.row({
      key: "memory-sidebar-btn",
      role: "button",
      label: t("sidebarLabel"),
      focusable: true,
      w: "full",
      h: 35,
      px: 10,
      gap: 8,
      align: "center",
      radius: 8,
      hover: "surface-hover",
      press: "surface-press",
      hoverGroup: true,
      onPress: view.Handler(() => openFromCommand(""))
    }, [
      ui.icon("brain", { key: "memory-sidebar-icon", size: 16, color: "#74777b", hoverGroupColor: "text-strong" }),
      ui.text(t("sidebarLabel"), { key: "memory-sidebar-label", size: 13, color: "#74777b", hoverGroupColor: "text-strong" })
    ])
  });
});
export {
  init_default as default
};
