import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import { normalizeLanguage, translate, type Language, type MessageKey } from "./i18n"

interface MemoryRecord {
  readonly id: number
  readonly scope: "global" | "project"
  readonly projectId: string | null
  readonly category: string
  readonly content: string
  readonly key: string | null
  readonly importance: number
  readonly confidence: number
  readonly status: "active" | "conflicted" | "superseded" | "deleted"
  readonly sourceType: string
  readonly sourceSessionId: string | null
  readonly sourceMessageId: string | null
  readonly createdAt: number
  readonly updatedAt: number
  readonly lastUsedAt: number | null
  readonly useCount: number
  readonly score?: number
}

interface MemoryStats {
  readonly total: number
  readonly active: number
  readonly conflicted: number
  readonly superseded: number
  readonly deleted: number
  readonly global: number
  readonly project: number
  readonly byCategory: Record<string, number>
  readonly oldest: number | null
  readonly newest: number | null
}

interface KnowledgeStats {
  readonly sessions: number
  readonly topics: number
  readonly chunks: number
  readonly indexedMessages: number
}

interface ChainStatus {
  readonly index: number
  readonly label: string
  readonly healthy: boolean
  readonly retryAt: number | null
  readonly failures: number
  readonly lastError: string | null
}

interface ServiceDiagnostics {
  readonly analyzer: ChainStatus[]
  readonly queued: number
  readonly lastAnalysisAt: number | null
  readonly lastAnalysisError: string | null
}

interface AnalyzerLink {
  readonly index: number
  readonly backend: "opencode" | "openai-compatible"
  readonly provider: string | null
  readonly model: string
  readonly baseUrl: string | null
  readonly timeoutMs: number | null
}

interface SessionInfo {
  readonly sessionId: string
  readonly projectId: string
  readonly title: string | null
  readonly summary: string | null
  readonly topics: string | null
  readonly messageCount: number
  readonly chunkCount: number
  readonly indexedThrough: string | null
  readonly createdAt: number | null
  readonly updatedAt: number | null
  readonly parentId: string | null
  readonly forkOf: string | null
}

interface MemoryOverview {
  readonly generatedAt: number
  readonly plugin: {
    readonly id: string
    readonly projectId: string | null
    readonly directory: string
    readonly databasePath: string
    readonly enabled: boolean
    readonly recallStep: string
  }
  readonly stats: { readonly current: MemoryStats; readonly all: MemoryStats }
  readonly knowledge: { readonly current: KnowledgeStats; readonly all: KnowledgeStats }
  readonly database: {
    readonly analyzedMessages: number
    readonly pendingWrites: number
    readonly forgottenTerms: number
    readonly memoryHistory: number
  }
  readonly diagnostics: ServiceDiagnostics
  readonly analyzer: {
    readonly chain: AnalyzerLink[]
    readonly timeoutMs: number
    readonly cooldownMs: number
    readonly maxRetries: number
    readonly maxInputChars: number
  }
  readonly config: {
    readonly ui?: { readonly recallStep: string; readonly language: Language }
    readonly scopes: { readonly global: boolean; readonly project: boolean }
    readonly context: Record<string, any>
    readonly indexing: Record<string, any>
    readonly quality: Record<string, any>
    readonly privacy: Record<string, any>
    readonly logging: {
      readonly level: string
      readonly file: string | null
      readonly daily: boolean
      readonly keepDays: number
      readonly maxFileBytes: number
    }
  }
  readonly categories: { readonly global: string[]; readonly project: string[] }
  readonly recent: MemoryRecord[]
  readonly conflicts: MemoryRecord[]
  readonly sessions: SessionInfo[]
  readonly forgottenTerms: string[]
}

interface SettingsPatch {
  readonly ui?: { readonly language?: Language }
  readonly scopes?: { readonly global?: boolean; readonly project?: boolean }
  readonly context?: { readonly budgetTokens?: number; readonly maxResults?: number }
  readonly indexing?: {
    readonly enabled?: boolean
    readonly fetchOriginals?: boolean
    readonly batchSize?: number
    readonly maxBatchesPerRun?: number
  }
  readonly quality?: {
    readonly autoSave?: boolean
    readonly minImportance?: number
    readonly keepHistory?: boolean
    readonly autoPrune?: boolean
    readonly pruneAfterDays?: number
    readonly pruneMaxImportance?: number
  }
  readonly privacy?: { readonly redact?: boolean }
}

type TabId = "overview" | "memory" | "analyzer" | "settings" | "help"
type MemoryScope = "global" | "project"
type MemoryFilterScope = "both" | MemoryScope
type MemoryStatusFilter = "all" | "active" | "conflicted" | "superseded"
type LoadTag = "idle" | "loading" | "ready" | "error"

interface OverviewState {
  tag: LoadTag
  attempt: number
  data: MemoryOverview | null
  error: string
}

interface MemoriesState {
  tag: LoadTag
  attempt: number
  records: MemoryRecord[]
  total: number
  error: string
  query: string
  scope: MemoryFilterScope
  status: MemoryStatusFilter
  page: number
}

const PAGE_SIZE = 20

const TABS: { id: TabId; labelKey: MessageKey; icon: string }[] = [
  { id: "overview", labelKey: "tabOverview", icon: "brain" },
  { id: "memory", labelKey: "tabMemory", icon: "bullet-list" },
  { id: "analyzer", labelKey: "tabAnalyzer", icon: "clock" },
  { id: "settings", labelKey: "tabSettings", icon: "settings-gear" },
  { id: "help", labelKey: "tabHelp", icon: "outline-list-changelog" },
]

const SCOPE_ITEMS: { id: MemoryFilterScope; icon: string; labelKey: MessageKey }[] = [
  { id: "both", icon: "bullet-list", labelKey: "scopeBoth" },
  { id: "global", icon: "outline-globe", labelKey: "scopeGlobalFilter" },
  { id: "project", icon: "folder", labelKey: "scopeProjectFilter" },
]

const STATUS_FILTERS: { id: MemoryStatusFilter; labelKey: MessageKey }[] = [
  { id: "all", labelKey: "filterAll" },
  { id: "active", labelKey: "filterActive" },
  { id: "conflicted", labelKey: "filterConflicted" },
  { id: "superseded", labelKey: "filterSuperseded" },
]

const CATEGORY_KEYS: Record<string, MessageKey> = {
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
  other: "category_other",
}

const COMMANDS: [string, MessageKey][] = [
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
  ["/memory privacy", "cmdPrivacy"],
]

const TONE_BACKGROUND: Record<Tone, Color> = {
  success: "status-success-bg",
  warning: "status-warning-bg",
  danger: "status-danger-bg",
  accent: "accent-subtle",
}

const TONE_FOREGROUND: Record<Tone, Color> = {
  success: "status-success",
  warning: "status-warning",
  danger: "status-danger",
  accent: "accent",
}

function pad2(value: number): string {
  return value < 10 ? "0" + String(value) : String(value)
}

function formatDate(timestamp: number | null | undefined): string {
  if (timestamp === null || timestamp === undefined || !Number.isFinite(timestamp)) return "—"
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return "—"
  return (
    pad2(date.getDate()) +
    "." +
    pad2(date.getMonth() + 1) +
    "." +
    String(date.getFullYear()) +
    " " +
    pad2(date.getHours()) +
    ":" +
    pad2(date.getMinutes()) +
    ":" +
    pad2(date.getSeconds())
  )
}

function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—"
  const text = String(value)
  const negative = text.startsWith("-")
  const digits = negative ? text.slice(1) : text
  let out = ""
  for (let i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 === 0) out += " "
    out += digits[i]
  }
  return (negative ? "-" : "") + out
}

function shortId(id: string | null | undefined): string {
  if (!id) return "—"
  return id.length > 10 ? id.slice(0, 8) + "…" : id
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

function normalizeScope(value: string | undefined): MemoryFilterScope {
  return value === "global" || value === "project" ? value : "both"
}

function normalizeStatus(value: string | undefined): MemoryStatusFilter {
  return value === "active" || value === "conflicted" || value === "superseded" ? value : "all"
}

export default plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const Dialog = ctx.GetService("Dialog")
  const Store = ctx.GetService("Store")
  const languageStore = Store.Value<string | null>("language", null)
  const changed = ctx.CreateSignal()
  const searchEditor = ctx.CreateEditor("")

  const optionUi =
    ctx.options && ctx.options.ui && typeof ctx.options.ui === "object"
      ? (ctx.options.ui as Record<string, unknown>)
      : {}
  let language: Language = normalizeLanguage(languageStore.Get() ?? optionUi.language ?? "uk")

  let activeTab: TabId = "overview"
  let overviewState: OverviewState = { tag: "idle", attempt: 0, data: null, error: "" }
  let memoriesState: MemoriesState = {
    tag: "idle",
    attempt: 0,
    records: [],
    total: 0,
    error: "",
    query: "",
    scope: "both",
    status: "all",
    page: 0,
  }
  let settingsStatus: { kind: "idle" | "saving" | "saved" | "error"; error: string } = { kind: "idle", error: "" }
  let settingsToken = 0
  let sidebarContribution: Contribution | null = null
  let searchTimer: TaskHandle | null = null

  function t(key: MessageKey, vars?: Record<string, string | number>): string {
    return translate(language, key, vars)
  }

  function formatDuration(ms: number | null | undefined): string {
    if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—"
    if (ms >= 60_000) return (ms / 60_000).toFixed(1) + " " + t("unitMin")
    if (ms >= 1000) return (ms / 1000).toFixed(1) + " " + t("unitSec")
    return String(ms) + " " + t("unitMs")
  }

  function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 " + t("unitByte")
    if (bytes >= 1_048_576) return (bytes / 1_048_576).toFixed(1) + " " + t("unitMB")
    if (bytes >= 1024) return (bytes / 1024).toFixed(1) + " " + t("unitKB")
    return String(bytes) + " " + t("unitByte")
  }

  function formatBool(value: unknown): string {
    return value ? t("yes") : t("no")
  }

  function formatList(value: unknown): string {
    if (Array.isArray(value)) return value.length > 0 ? value.map((item) => String(item)).join(", ") : "—"
    if (value === null || value === undefined) return "—"
    if (typeof value === "boolean") return formatBool(value)
    if (typeof value === "object") {
      try {
        return JSON.stringify(value)
      } catch {
        return String(value)
      }
    }
    return String(value)
  }

  function recallLabel(value: string): string {
    if (value === "off") return t("recallOff")
    if (value === "tool") return t("recallTool")
    if (value === "synthetic") return t("recallSynthetic")
    return value
  }

  function categoryLabel(category: string): string {
    const key = CATEGORY_KEYS[category]
    return key ? t(key) : category
  }

  function statusLabel(status: string): string {
    if (status === "active") return t("statusActive")
    if (status === "conflicted") return t("statusConflicted")
    if (status === "superseded") return t("statusSuperseded")
    if (status === "deleted") return t("statusDeleted")
    return status
  }

  function statusTone(status: string): Tone {
    if (status === "active") return "success"
    if (status === "conflicted") return "warning"
    if (status === "deleted") return "danger"
    return "accent"
  }

  function statusIcon(status: string): string {
    if (status === "active") return "circle-check"
    if (status === "conflicted") return "warning"
    if (status === "deleted") return "close-small"
    return "clock"
  }

  function statusHelp(status: string): string {
    if (status === "active") return t("helpStatusActive")
    if (status === "conflicted") return t("helpStatusConflicted")
    if (status === "superseded") return t("helpStatusSuperseded")
    if (status === "deleted") return t("helpStatusDeleted")
    return ""
  }

  function scopeLabel(scope: string): string {
    return scope === "global" ? t("scopeGlobal") : t("scopeProject")
  }

  function scopeHelp(scope: string): string {
    return scope === "global" ? t("helpScopeGlobal") : t("helpScopeProject")
  }

  function backendLabel(value: string): string {
    return value === "openai-compatible" ? t("backendOpenAI") : t("backendOpenCode")
  }

  function rpcError(res: ServerResponse): string {
    let detail = res && res.error ? String(res.error) : ""
    const body = res ? res.json : null
    if (!detail && body && typeof body === "object") {
      const record = body as Record<string, any>
      if (record.message) detail = String(record.message)
      else if (record.error) detail = String(record.error)
    }
    if (!detail && res && res.text) detail = String(res.text).slice(0, 300)
    const status = res && res.status > 0 ? "HTTP " + String(res.status) : ""
    let message = status && detail ? status + ": " + detail : status || detail || t("unknownServerError")
    if (res && (res.status === 404 || res.status === 405 || res.status === 501)) {
      message += t("rpcMissingSuffix")
    } else if (/capabilit|permission|forbidden|denied/i.test(message)) {
      message += t("rpcCapabilitySuffix")
    }
    return message
  }

  function rpcOutput(res: ServerResponse): Record<string, any> | null {
    const raw = res.json && typeof res.json === "object" ? (res.json as Record<string, any>) : null
    if (raw && raw.output && typeof raw.output === "object") return raw.output as Record<string, any>
    return raw
  }

  function syncLanguageFromOverview(data: MemoryOverview): void {
    const stored = languageStore.Get()
    const serverLanguage = normalizeLanguage(data.config?.ui?.language)
    if (stored === null) {
      if (serverLanguage !== language) {
        language = serverLanguage
        sidebarContribution?.Refresh()
      }
      languageStore.Set(serverLanguage)
      changed.Fire()
      return
    }
    const storedLanguage = normalizeLanguage(stored)
    if (storedLanguage !== serverLanguage) {
      void persistSettings({ ui: { language: storedLanguage } }, true)
    }
  }

  function loadOverview(): void {
    const attempt = overviewState.attempt + 1
    if (!Server.IsLive()) {
      overviewState = {
        tag: "error",
        attempt,
        data: overviewState.data,
        error: t("serverUnavailable"),
      }
      changed.Fire()
      return
    }
    overviewState = { tag: "loading", attempt, data: overviewState.data, error: "" }
    changed.Fire()
    task.spawn(async () => {
      try {
        const res = await Server.RpcAsync("opencode-memory", "overview", {})
        if (overviewState.attempt !== attempt) return
        const output = res.ok ? rpcOutput(res) : null
        if (res.ok && output && typeof output === "object") {
          const data = output as MemoryOverview
          overviewState = { tag: "ready", attempt, data, error: "" }
          syncLanguageFromOverview(data)
        } else {
          overviewState = { tag: "error", attempt, data: overviewState.data, error: rpcError(res) }
        }
      } catch (error) {
        if (overviewState.attempt !== attempt) return
        overviewState = { tag: "error", attempt, data: overviewState.data, error: errorMessage(error) }
      }
      changed.Fire()
    })
  }

  function loadMemories(query: string, scope: MemoryFilterScope, status: MemoryStatusFilter, page: number): void {
    const nextQuery = (query ?? "").trim()
    const nextScope = normalizeScope(scope)
    const nextStatus = normalizeStatus(status)
    const nextPage = Number.isFinite(page) ? Math.max(0, Math.trunc(page)) : 0
    const attempt = memoriesState.attempt + 1
    if (!Server.IsLive()) {
      memoriesState = {
        ...memoriesState,
        tag: "error",
        attempt,
        error: t("serverUnavailable"),
        query: nextQuery,
        scope: nextScope,
        status: nextStatus,
        page: nextPage,
      }
      changed.Fire()
      return
    }
    memoriesState = {
      ...memoriesState,
      tag: "loading",
      attempt,
      error: "",
      query: nextQuery,
      scope: nextScope,
      status: nextStatus,
      page: nextPage,
    }
    changed.Fire()
    task.spawn(async () => {
      try {
        const input: Record<string, any> = {
          scope: nextScope,
          status: nextStatus,
          limit: PAGE_SIZE,
          offset: nextPage * PAGE_SIZE,
        }
        if (nextQuery) input.query = nextQuery
        const res = await Server.RpcAsync("opencode-memory", "memories", input)
        if (memoriesState.attempt !== attempt) return
        const json = res.ok ? rpcOutput(res) : null
        if (res.ok && json && Array.isArray(json.records)) {
          const records = json.records as MemoryRecord[]
          const total = typeof json.total === "number" && Number.isFinite(json.total) ? json.total : records.length
          memoriesState = {
            tag: "ready",
            attempt,
            records,
            total,
            error: "",
            query: nextQuery,
            scope: nextScope,
            status: nextStatus,
            page: nextPage,
          }
        } else {
          memoriesState = {
            ...memoriesState,
            tag: "error",
            attempt,
            error: rpcError(res),
            query: nextQuery,
            scope: nextScope,
            status: nextStatus,
            page: nextPage,
          }
        }
      } catch (error) {
        if (memoriesState.attempt !== attempt) return
        memoriesState = {
          ...memoriesState,
          tag: "error",
          attempt,
          error: errorMessage(error),
          query: nextQuery,
          scope: nextScope,
          status: nextStatus,
          page: nextPage,
        }
      }
      changed.Fire()
    })
  }

  function persistSettings(patch: SettingsPatch, quiet: boolean): void {
    const token = ++settingsToken
    if (!quiet) {
      settingsStatus = { kind: "saving", error: "" }
      changed.Fire()
    }
    if (!Server.IsLive()) {
      if (!quiet) {
        settingsStatus = { kind: "error", error: t("serverUnavailable") }
        changed.Fire()
      }
      return
    }
    task.spawn(async () => {
      try {
        const res = await Server.RpcAsync("opencode-memory", "updateSettings", { patch })
        if (token !== settingsToken && quiet) return
        const output = res.ok ? rpcOutput(res) : null
        if (res.ok && output && output.ok !== false) {
          settingsStatus = { kind: "saved", error: "" }
          changed.Fire()
          if (!quiet) loadOverview()
        } else {
          const error = output && output.error ? String(output.error) : rpcError(res)
          settingsStatus = { kind: "error", error }
          changed.Fire()
        }
      } catch (error) {
        settingsStatus = { kind: "error", error: errorMessage(error) }
        changed.Fire()
      }
    })
  }

  function saveSettings(patch: SettingsPatch): void {
    persistSettings(patch, false)
  }

  function resetSettings(): void {
    const token = ++settingsToken
    settingsStatus = { kind: "saving", error: "" }
    changed.Fire()
    if (!Server.IsLive()) {
      settingsStatus = { kind: "error", error: t("serverUnavailable") }
      changed.Fire()
      return
    }
    task.spawn(async () => {
      try {
        const res = await Server.RpcAsync("opencode-memory", "resetSettings", {})
        if (token !== settingsToken) return
        const output = res.ok ? rpcOutput(res) : null
        if (res.ok && output && output.ok !== false) {
          languageStore.Set(null)
          settingsStatus = { kind: "saved", error: "" }
          changed.Fire()
          loadOverview()
        } else {
          const error = output && output.error ? String(output.error) : rpcError(res)
          settingsStatus = { kind: "error", error }
          changed.Fire()
        }
      } catch (error) {
        settingsStatus = { kind: "error", error: errorMessage(error) }
        changed.Fire()
      }
    })
  }

  function setLanguage(next: Language): void {
    if (next === language) return
    language = next
    languageStore.Set(next)
    changed.Fire()
    sidebarContribution?.Refresh()
    persistSettings({ ui: { language: next } }, true)
  }

  let refreshFeedback: "idle" | "busy" | "done" = "idle"
  let refreshToken = 0

  function refreshAll(): void {
    const token = ++refreshToken
    refreshFeedback = "busy"
    changed.Fire()
    loadOverview()
    loadMemories(searchEditor.Text(), memoriesState.scope, memoriesState.status, memoriesState.page)
    task.delay(0.7, () => {
      if (refreshToken !== token) return
      refreshFeedback = "done"
      changed.Fire()
      task.delay(1.4, () => {
        if (refreshToken !== token) return
        refreshFeedback = "idle"
        changed.Fire()
      })
    })
  }

  function switchTab(tab: TabId): void {
    activeTab = tab
    if (tab === "memory" && memoriesState.tag === "idle") {
      loadMemories(searchEditor.Text(), memoriesState.scope, memoriesState.status, memoriesState.page)
      return
    }
    changed.Fire()
  }

  function openFromCommand(input: string | undefined): void {
    const text = (input ?? "").trim()
    let query = ""
    let scope = memoriesState.scope
    let status = memoriesState.status
    if (!text) {
      activeTab = "overview"
      status = "all"
    } else {
      const parts = text.split(/\s+/)
      const command = (parts[0] ?? "").toLowerCase()
      const rest = text.slice((parts[0] ?? "").length).trim()
      if (command === "stats") {
        activeTab = "overview"
      } else if (command === "analyzer") {
        activeTab = "analyzer"
      } else if (command === "privacy" || command === "settings") {
        activeTab = "settings"
      } else if (command === "conflicts") {
        activeTab = "memory"
        status = "conflicted"
        query = ""
        searchEditor.SetText("")
      } else if (command === "list") {
        activeTab = "memory"
        const match = text.match(/--scope(?:=|\s+)(global|project)/i)
        scope = normalizeScope(match ? match[1].toLowerCase() : "both")
        status = "all"
        searchEditor.SetText("")
      } else if (command === "search" || command === "пошук") {
        activeTab = "memory"
        status = "all"
        query = rest
        searchEditor.SetText(query)
      } else {
        activeTab = "memory"
        status = "all"
        query = text
        searchEditor.SetText(query)
      }
    }
    if (searchTimer) {
      searchTimer.cancel()
      searchTimer = null
    }
    memoriesState = { ...memoriesState, scope, status, page: 0 }
    Dialog.Open("overview")
    loadOverview()
    loadMemories(query, scope, status, 0)
  }

  searchEditor.Changed.Connect((text) => {
    if (searchTimer) {
      searchTimer.cancel()
      searchTimer = null
    }
    if (activeTab !== "memory") return
    searchTimer = task.delay(0.25, () => {
      searchTimer = null
      loadMemories(text, memoriesState.scope, memoriesState.status, 0)
    })
  })

  function helpIcon(key: string, text: string): UiNode {
    return ui.row(
      {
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
        helpSide: "top",
      },
      [ui.text("?", { key: key + "-mark", size: 10, weight: "semibold", color: "text-weak" })],
    )
  }

  function labelWithHelp(key: string, label: string, help: string, opts?: { size?: number; color?: Color; weight?: FontWeight }): UiNode {
    return ui.row({ key, gap: 4, align: "center", wrap: true, minW: 0 }, [
      ui.text(label, {
        key: key + "-text",
        size: opts && opts.size !== undefined ? opts.size : 11,
        color: opts && opts.color ? opts.color : "text-weak",
        weight: opts && opts.weight ? opts.weight : "regular",
        wrap: true,
      }),
      helpIcon(key + "-help", help),
    ])
  }

  function sectionLabel(key: string, text: string, help?: string): UiNode {
    if (!help) return ui.text(text, { key, size: 12, weight: "semibold", color: "text-weak", tracking: 0.4 })
    return ui.row({ key: key + "-row", gap: 5, align: "center", wrap: true, w: "full" }, [
      ui.text(text, { key, size: 12, weight: "semibold", color: "text-weak", tracking: 0.4 }),
      helpIcon(key + "-help", help),
    ])
  }

  function cardDescription(key: string, text: string): UiNode {
    return ui.text(text, { key, size: 11, color: "text-weaker", wrap: true, lineHeight: 16 })
  }

  function badge(key: string, text: string, help?: string): UiNode {
    return ui.badge({
      key,
      text,
      ...(help ? { help, helpSide: "top" as Side } : {}),
    })
  }

  function statusChip(key: string, text: string, tone?: Tone, icon?: string, help?: string): UiNode {
    return ui.row(
      {
        key,
        gap: 5,
        align: "center",
        px: 8,
        py: 4,
        radius: 999,
        fill: tone ? TONE_BACKGROUND[tone] : "surface-2",
        shrink: true,
        cursor: "default",
        ...(help ? { help, helpSide: "top" as Side } : {}),
      },
      [
        icon ? ui.icon(icon, { key: key + "-icon", size: 13, color: tone ? TONE_FOREGROUND[tone] : "text-weak" }) : null,
        ui.text(text, { key: key + "-text", size: 12, weight: "medium", color: "text-base", noWrap: true }),
      ],
    )
  }

  function chipRow(key: string, items: string[]): UiNode {
    if (items.length === 0) return ui.text(t("none"), { key: key + "-empty", size: 12, color: "text-weaker" })
    return ui.row(
      { key, gap: 6, wrap: true, align: "center", w: "full" },
      items.map((item, index) => badge(key + "-" + String(index), item)),
    )
  }

  function card(key: string, children: (UiNode | null | undefined | false)[], extra?: UiBoxProps): UiNode {
    return ui.col(
      {
        key,
        fill: "surface-1",
        border: "border-weak",
        radius: 10,
        pad: 14,
        gap: 10,
        minW: 0,
        ...(extra ?? {}),
      },
      children,
    )
  }

  function infoRow(key: string, label: string, value: unknown, mono?: boolean, clamp?: boolean, help?: string): UiNode {
    const text = formatList(value)
    const labelNode = help
      ? ui.row({ key: key + "-label-wrap", gap: 4, align: "start", w: 152, shrink: true }, [
          ui.text(label, { key: key + "-label", size: 12, color: "text-weak", wrap: true, shrink: true }),
          helpIcon(key + "-help", help),
        ])
      : ui.text(label, { key: key + "-label", size: 12, color: "text-weak", w: 152, shrink: true, wrap: true })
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
        help: clamp ? text : undefined,
      }),
    ])
  }

  function metricTile(key: string, label: string, value: string, help?: string): UiNode {
    return ui.col({ key, fill: "surface-2", radius: 8, pad: 10, gap: 3, minW: 0 }, [
      help
        ? labelWithHelp(key + "-label-wrap", label, help, { size: 11, color: "text-weak" })
        : ui.text(label, { key: key + "-label", size: 11, color: "text-weak", wrap: true }),
      ui.text(value, { key: key + "-value", size: 14, weight: "medium", color: "text-strong", wrap: true }),
    ])
  }

  function statCard(key: string, label: string, value: number, help?: string): UiNode {
    return ui.col({ key, fill: "surface-1", border: "border-weak", radius: 10, pad: 12, gap: 4, minW: 0 }, [
      help
        ? labelWithHelp(key + "-label-wrap", label, help, { size: 11, color: "text-weak" })
        : ui.text(label, { key: key + "-label", size: 11, color: "text-weak", wrap: true }),
      ui.metric({
        key: key + "-value",
        value: Number.isFinite(value) ? value : 0,
        text: formatNumber(value),
        size: 24,
        weight: "semibold",
        color: "text-strong",
      }),
    ])
  }

  function settingRow(key: string, label: string, help: string, control: UiNode, controlW = 168): UiNode {
    return ui.row({ key, gap: 12, align: "center", justify: "between", w: "full" }, [
      ui.row({ key: key + "-label-area", gap: 5, align: "center", grow: 1, minW: 0, shrink: true }, [
        ui.text(label, { key: key + "-label", size: 12, color: "text-base", wrap: true, shrink: true }),
        help ? helpIcon(key + "-help", help) : null,
      ]),
      ui.row({ key: key + "-control", w: controlW, shrink: true, align: "center", justify: "end" }, [control]),
    ])
  }

  function settingSwitchRow(
    key: string,
    label: string,
    help: string,
    checked: boolean,
    onChange: UiHandler,
  ): UiNode {
    return settingRow(key, label, help, ui.switch({ key: key + "-switch", checked, onChange }))
  }

  function settingSelectRow(
    key: string,
    label: string,
    help: string,
    value: string,
    options: UiSelectOption[],
    onChange: UiHandler,
  ): UiNode {
    return settingRow(
      key,
      label,
      help,
      ui.select({ key: key + "-select", value, options, onChange, w: 168 }),
    )
  }

  function settingInfoRow(
    key: string,
    label: string,
    value: unknown,
    opts?: { mono?: boolean; help?: string },
  ): UiNode {
    const text = formatList(value)
    return settingRow(
      key,
      label,
      opts && opts.help ? opts.help : "",
      ui.text(text, {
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
        help: text,
      }),
    )
  }

  function numberSelectOptions(currentValue: unknown, choices: number[]): UiSelectOption[] {
    const current = typeof currentValue === "number" && Number.isFinite(currentValue) ? currentValue : null
    const values = current !== null && choices.indexOf(current) < 0 ? choices.concat(current).sort((a, b) => a - b) : choices
    return values.map((value) => ({ value: String(value), label: formatNumber(value) }))
  }

  function memoryCompact(record: MemoryRecord, key: string): UiNode {
    const parts: string[] = []
    if (record.key) parts.push(t("memoryKeyPrefix", { key: record.key }))
    parts.push(t("memoryUpdated", { date: formatDate(record.updatedAt) }))
    parts.push(t("memoryUses", { count: record.useCount }))
    return ui.col({ key, fill: "surface-2", radius: 8, pad: 10, gap: 6, minW: 0 }, [
      ui.row({ key: key + "-head", gap: 6, wrap: true, align: "center", w: "full" }, [
        badge(key + "-id", "#" + String(record.id)),
        statusChip(
          key + "-status",
          statusLabel(record.status),
          statusTone(record.status),
          statusIcon(record.status),
          statusHelp(record.status),
        ),
        badge(key + "-scope", scopeLabel(record.scope), scopeHelp(record.scope)),
        badge(key + "-category", categoryLabel(record.category)),
        badge(key + "-importance", t("memoryImportanceShort", { value: record.importance })),
      ]),
      ui.text(record.content, {
        key: key + "-content",
        size: 12,
        color: "text-base",
        wrap: true,
        lineHeight: 17,
        selectable: true,
        maxLines: 3,
        truncate: true,
      }),
      ui.text(parts.join(" · "), { key: key + "-meta", size: 11, color: "text-weaker", wrap: true }),
    ])
  }

  function memoryCard(record: MemoryRecord, key: string): UiNode {
    const meta: string[] = []
    meta.push(t("memoryId", { id: record.id }))
    if (record.key) meta.push(t("memoryKeyPrefix", { key: record.key }))
    meta.push(t("memoryUpdated", { date: formatDate(record.updatedAt) }))
    meta.push(t("memoryCreated", { date: formatDate(record.createdAt) }))
    meta.push(t("memoryUses", { count: record.useCount }))
    if (record.lastUsedAt) meta.push(t("memoryLastUsed", { date: formatDate(record.lastUsedAt) }))
    if (record.sourceSessionId) meta.push(t("memorySession", { id: shortId(record.sourceSessionId) }))
    if (record.projectId) meta.push(t("memoryProject", { id: shortId(record.projectId) }))
    return ui.col({
      key,
      fill: "surface-1",
      border: "border-weak",
      radius: 10,
      pad: 12,
      gap: 8,
      minW: 0,
    }, [
      ui.row({ key: key + "-head", gap: 6, wrap: true, align: "center", w: "full" }, [
        statusChip(
          key + "-status",
          statusLabel(record.status),
          statusTone(record.status),
          statusIcon(record.status),
          statusHelp(record.status),
        ),
        badge(key + "-id", "#" + String(record.id)),
        badge(key + "-scope", scopeLabel(record.scope), scopeHelp(record.scope)),
        badge(key + "-category", categoryLabel(record.category)),
        badge(key + "-importance", t("memoryImportance", { value: record.importance })),
        badge(key + "-confidence", t("memoryConfidence", { value: record.confidence })),
      ]),
      ui.text(record.content, {
        key: key + "-content",
        size: 13,
        color: "text-base",
        wrap: true,
        lineHeight: 19,
        selectable: true,
      }),
      ui.text(meta.join(" · "), { key: key + "-meta", size: 11, color: "text-weaker", wrap: true, selectable: true }),
    ])
  }

  function errorBox(key: string, message: string, retry: () => void, view: View): UiNode {
    return ui.col({
      key,
      fill: "status-danger-bg",
      border: "status-danger",
      radius: 10,
      pad: 12,
      gap: 8,
      w: "full",
    }, [
      ui.row({ key: key + "-head", gap: 8, align: "center", wrap: true }, [
        ui.icon("warning", { key: key + "-icon", color: "status-danger" }),
        ui.text(t("errorTitle"), { key: key + "-title", size: 12, weight: "semibold", color: "status-danger" }),
      ]),
      ui.text(message, { key: key + "-message", size: 12, color: "text-base", wrap: true, selectable: true }),
      ui.row({ key: key + "-actions", gap: 8 }, [
        ui.button({
          key: key + "-retry",
          text: t("retry"),
          icon: "refresh",
          variant: "outline",
          size: "small",
          onPress: view.Handler(() => retry()),
        }),
      ]),
    ])
  }

  function renderLoadingState(): UiNode {
    return ui.col({ key: "memory-loading-state", grow: 1, minH: 260, center: true, gap: 10 }, [
      ui.loader({ key: "memory-loading-spinner" }),
      ui.text(t("loadingData"), { key: "memory-loading-text", size: 13, color: "text-weak" }),
    ])
  }

  function renderErrorState(view: View, message: string): UiNode {
    return card("memory-fatal-error", [
      ui.row({ key: "memory-fatal-head", gap: 8, align: "center" }, [
        ui.icon("warning", { key: "memory-fatal-icon", color: "status-danger" }),
        ui.text(t("fatalTitle"), {
          key: "memory-fatal-title",
          size: 15,
          weight: "semibold",
          color: "text-strong",
        }),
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
            loadOverview()
            loadMemories(searchEditor.Text(), memoriesState.scope, memoriesState.status, memoriesState.page)
          }),
        }),
      ]),
    ])
  }

  function renderStatusCard(data: MemoryOverview): UiNode {
    const diag = data.diagnostics
    const unhealthy = diag.analyzer.filter((entry) => !entry.healthy).length
    return card("status-card", [
      ui.row({ key: "status-badges", gap: 6, wrap: true, align: "center", w: "full" }, [
        statusChip(
          "status-enabled",
          data.plugin.enabled ? t("pluginEnabled") : t("pluginDisabled"),
          data.plugin.enabled ? "success" : "danger",
          data.plugin.enabled ? "circle-check" : "warning",
          t("helpPluginStatus"),
        ),
        statusChip(
          "status-analyzer",
          unhealthy === 0
            ? t("analyzerAllOk", { count: diag.analyzer.length })
            : t("analyzerPaused", { unhealthy, total: diag.analyzer.length }),
          unhealthy === 0 ? "success" : "warning",
          unhealthy === 0 ? "circle-check" : "warning",
          t("helpAnalyzerStatus"),
        ),
        statusChip(
          "status-queue",
          diag.queued > 0 ? t("queuePending", { count: diag.queued }) : t("queueEmpty"),
          diag.queued > 0 ? "warning" : "success",
          "clock",
          t("helpQueueStatus"),
        ),
        badge("status-recall", t("recallChip", { value: recallLabel(data.plugin.recallStep) }), t("helpRecall")),
        badge(
          "status-project",
          t("projectChip", { value: data.plugin.projectId ? shortId(data.plugin.projectId) : t("none") }),
          t("helpProject"),
        ),
      ]),
      ui.divider({ key: "status-divider" }),
      infoRow("status-directory", t("directory"), data.plugin.directory, true),
      infoRow("status-db-path", t("dbFile"), data.plugin.databasePath, true),
      infoRow("status-updated", t("dataUpdated"), formatDate(data.generatedAt)),
      infoRow(
        "status-last-analysis",
        t("lastAnalysis"),
        data.diagnostics.lastAnalysisAt ? formatDate(data.diagnostics.lastAnalysisAt) : t("lastAnalysisNever"),
        false,
        false,
        t("helpLastAnalysis"),
      ),
      diag.lastAnalysisError
        ? ui.text(t("lastAnalysisError", { error: diag.lastAnalysisError }), {
            key: "status-last-error",
            size: 12,
            color: "status-danger",
            wrap: true,
            selectable: true,
          })
        : null,
    ])
  }

  function renderOverview(data: MemoryOverview): UiNode {
    const current = data.stats.current
    const all = data.stats.all
    const categoryPairs = Object.entries(current.byCategory ?? {}).sort((a, b) => b[1] - a[1])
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
          statCard("stat-categories", t("statCategories"), categoryPairs.length, t("statCategoriesHelp")),
        ]),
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
          infoRow("knowledge-all-messages", t("knowledgeMessagesAll"), data.knowledge.all.indexedMessages),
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
          infoRow("database-newest", t("databaseNewest"), formatDate(current.newest)),
        ]),
      ]),
      card("categories-card", [
        sectionLabel("categories-title", t("categoriesTitle")),
        cardDescription("categories-desc", t("categoriesDesc")),
        categoryPairs.length > 0
          ? ui.col({ key: "categories-chips", gap: 6, w: "full" }, [
              ui.text(t("categoriesDistribution"), {
                key: "categories-note",
                size: 11,
                color: "text-weaker",
              }),
              chipRow(
                "categories-distribution-chips",
                categoryPairs.map(([name, count]) => categoryLabel(name) + " · " + String(count)),
              ),
            ])
          : ui.text(t("categoriesEmpty"), { key: "categories-empty", size: 12, color: "text-weak" }),
        ui.divider({ key: "categories-divider" }),
        ui.col({ key: "categories-global-block", gap: 6, w: "full" }, [
          ui.text(t("categoriesGlobal"), { key: "categories-global-label", size: 11, color: "text-weak" }),
          chipRow("categories-global-chips", data.categories.global.map((entry) => categoryLabel(entry))),
        ]),
        ui.col({ key: "categories-project-block", gap: 6, w: "full" }, [
          ui.text(t("categoriesProject"), { key: "categories-project-label", size: 11, color: "text-weak" }),
          chipRow("categories-project-chips", data.categories.project.map((entry) => categoryLabel(entry))),
        ]),
      ]),
      card("recent-card", [
        sectionLabel("recent-title", t("recentTitle", { count: data.recent.length })),
        data.recent.length > 0
          ? ui.col({ key: "recent-list", gap: 8, w: "full" }, data.recent.map((record) => memoryCompact(record, "recent-" + record.id)))
          : ui.text(t("recentEmpty"), { key: "recent-empty", size: 12, color: "text-weak" }),
      ]),
      card("conflicts-card", [
        sectionLabel("conflicts-title", t("conflictsTitle", { count: data.conflicts.length })),
        data.conflicts.length > 0
          ? ui.col({ key: "conflicts-list", gap: 8, w: "full" }, data.conflicts.map((record) => memoryCompact(record, "conflict-" + record.id)))
          : ui.text(t("conflictsEmpty"), { key: "conflicts-empty", size: 12, color: "text-weak" }),
      ]),
      card("sessions-card", [
        sectionLabel("sessions-title", t("sessionsTitle", { count: data.sessions.length })),
        data.sessions.length > 0
          ? ui.col({ key: "sessions-list", gap: 8, w: "full" }, data.sessions.map((session) => renderSessionRow(session)))
          : ui.text(t("sessionsEmpty"), { key: "sessions-empty", size: 12, color: "text-weak" }),
        ui.divider({ key: "sessions-divider" }),
        ui.col({ key: "forgotten-block", gap: 6, w: "full" }, [
          ui.text(t("forgottenTitle"), { key: "forgotten-label", size: 11, color: "text-weak" }),
          chipRow("forgotten-chips", data.forgottenTerms),
        ]),
      ]),
    ])
  }

  function renderSessionRow(session: SessionInfo): UiNode {
    const key = "session-" + session.sessionId
    const meta = t("sessionUpdated", { date: formatDate(session.updatedAt) }) +
      (session.indexedThrough ? " · " + t("sessionIndexedTo", { value: session.indexedThrough }) : "")
    return ui.col({ key, fill: "surface-2", radius: 8, pad: 10, gap: 5, minW: 0 }, [
      ui.row({ key: key + "-head", gap: 6, wrap: true, align: "center", w: "full" }, [
        ui.text(session.title || t("noName"), {
          key: key + "-title",
          size: 13,
          weight: "medium",
          color: "text-strong",
          wrap: true,
          grow: 1,
          minW: 0,
        }),
        badge(key + "-id", shortId(session.sessionId)),
      ]),
      ui.row({ key: key + "-meta", gap: 6, wrap: true, align: "center", w: "full" }, [
        badge(key + "-messages", t("sessionMessages", { count: session.messageCount })),
        badge(key + "-chunks", t("sessionChunks", { count: session.chunkCount })),
        session.parentId ? badge(key + "-child", t("sessionChild")) : null,
        session.forkOf ? badge(key + "-fork", t("sessionFork")) : null,
        ui.text(meta, { key: key + "-time", size: 11, color: "text-weaker", wrap: true }),
      ]),
      session.topics
        ? ui.text(session.topics, {
            key: key + "-topics",
            size: 11,
            color: "text-weak",
            wrap: true,
            maxLines: 2,
            truncate: true,
          })
        : null,
    ])
  }

  function renderMemoryTab(view: View, data: MemoryOverview | null): UiNode {
    const state = memoriesState
    const conflicts = data?.conflicts ?? []
    const loading = state.tag === "loading"
    const initialLoading = state.tag === "idle" || (loading && state.records.length === 0)
    const totalPages = Math.max(1, Math.ceil(state.total / PAGE_SIZE))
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
                searchTimer.cancel()
                searchTimer = null
              }
              loadMemories(event.text ?? searchEditor.Text(), memoriesState.scope, memoriesState.status, 0)
            }),
          }),
          ui.row(
            {
              key: "memory-scope-seg",
              gap: 2,
              align: "center",
              fill: "surface-1",
              border: "border-weak",
              radius: 10,
              pad: 3,
            },
            SCOPE_ITEMS.map((item) =>
              ui.button({
                key: "memory-scope-btn-" + item.id,
                text: t(item.labelKey),
                icon: item.icon,
                variant: state.scope === item.id ? "contrast" : "ghost",
                size: "small",
                pressed: state.scope === item.id,
                onPress: view.Handler(() => loadMemories(searchEditor.Text(), item.id, memoriesState.status, 0)),
              }),
            ),
          ),
        ]),
        ui.row({ key: "memory-status-row", gap: 8, align: "center", wrap: true, w: "full" }, [
          ui.text(t("filterStatusLabel"), { key: "memory-status-label", size: 11, color: "text-weak" }),
          ui.row(
            {
              key: "memory-status-seg",
              gap: 2,
              align: "center",
              wrap: true,
              fill: "surface-1",
              border: "border-weak",
              radius: 10,
              pad: 3,
            },
            STATUS_FILTERS.map((item) =>
              ui.button({
                key: "memory-status-btn-" + item.id,
                text: t(item.labelKey),
                variant: state.status === item.id ? "contrast" : "ghost",
                size: "small",
                pressed: state.status === item.id,
                onPress: view.Handler(() => loadMemories(searchEditor.Text(), memoriesState.scope, item.id, 0)),
              }),
            ),
          ),
        ]),
        ui.row({ key: "memory-summary-row", gap: 8, align: "center", wrap: true, w: "full" }, [
          ui.text(state.query ? t("memorySummaryQuery", { query: state.query }) : t("memorySummaryAll"), {
            key: "memory-summary-query",
            size: 12,
            color: "text-weak",
            grow: 1,
            wrap: true,
          }),
          ui.badge({
            key: "memory-summary-count",
            text: t("memorySummaryCount", { shown: state.records.length, total: state.total }),
          }),
        ]),
      ]),
      state.error ? errorBox("memory-list-error", state.error, () => loadMemories(memoriesState.query, memoriesState.scope, memoriesState.status, memoriesState.page), view) : null,
      initialLoading
        ? ui.col({ key: "memory-list-loading", center: true, pad: 28, gap: 10 }, [
            ui.loader({ key: "memory-list-spinner" }),
            ui.text(t("loadingRecords"), { key: "memory-list-loading-text", size: 12, color: "text-weak" }),
          ])
        : state.records.length === 0
          ? ui.box(
              {
                key: "memory-list-empty",
                fill: "surface-1",
                border: "border-weak",
                radius: 10,
                pad: 24,
                center: true,
                w: "full",
              },
              [
                ui.text(state.query ? t("emptyQuery") : t("emptyMemory"), {
                  key: "memory-list-empty-text",
                  size: 13,
                  color: "text-weak",
                  wrap: true,
                }),
              ],
            )
          : ui.col(
              { key: "memory-records", gap: 10, w: "full" },
              state.records.map((record) => memoryCard(record, "memory-record-" + record.id)),
            ),
      state.total > PAGE_SIZE
        ? ui.row({ key: "memory-pagination", gap: 8, align: "center", justify: "between", wrap: true, w: "full" }, [
            ui.button({
              key: "memory-page-prev",
              text: t("pagePrev"),
              variant: "outline",
              size: "small",
              disabled: state.page <= 0,
              onPress: view.Handler(() =>
                loadMemories(searchEditor.Text(), memoriesState.scope, memoriesState.status, memoriesState.page - 1),
              ),
            }),
            ui.text(t("pageInfo", { page: state.page + 1, pages: totalPages }), {
              key: "memory-page-info",
              size: 12,
              color: "text-weak",
            }),
            ui.button({
              key: "memory-page-next",
              text: t("pageNext"),
              variant: "outline",
              size: "small",
              disabled: (state.page + 1) * PAGE_SIZE >= state.total,
              onPress: view.Handler(() =>
                loadMemories(searchEditor.Text(), memoriesState.scope, memoriesState.status, memoriesState.page + 1),
              ),
            }),
          ])
        : null,
      conflicts.length > 0 && !state.query && state.status === "all"
        ? card("memory-tab-conflicts", [
            sectionLabel("memory-tab-conflicts-title", t("memoryTabConflictsTitle", { count: conflicts.length })),
            ui.col(
              { key: "memory-tab-conflicts-list", gap: 8, w: "full" },
              conflicts.map((record) => memoryCompact(record, "memory-tab-conflict-" + record.id)),
            ),
          ])
        : null,
    ])
  }

  function renderAnalyzerTab(view: View, data: MemoryOverview): UiNode {
    const diag = data.diagnostics
    const loading = overviewState.tag === "loading" || refreshFeedback === "busy"
    const allHealthy = diag.analyzer.every((entry) => entry.healthy)
    const statusByIndex = new Map<number, ChainStatus>()
    for (const status of diag.analyzer) statusByIndex.set(status.index, status)
    return ui.col({ key: "tab-analyzer", gap: 12, w: "full" }, [
      card("analyzer-diag-card", [
        sectionLabel("analyzer-diag-title", t("analyzerDiagTitle")),
        ui.row({ key: "analyzer-diag-badges", gap: 6, wrap: true, align: "center", w: "full" }, [
          statusChip(
            "analyzer-diag-health",
            allHealthy ? t("analyzerAllHealthy") : t("analyzerSomePaused"),
            allHealthy ? "success" : "warning",
            allHealthy ? "circle-check" : "warning",
            t("helpAnalyzerStatus"),
          ),
          badge("analyzer-diag-queued", t("analyzerQueue", { count: diag.queued }), t("helpQueueStatus")),
          badge(
            "analyzer-diag-last",
            t("analyzerLastRun", {
              value: diag.lastAnalysisAt ? formatDate(diag.lastAnalysisAt) : "—",
            }),
            t("helpLastAnalysis"),
          ),
        ]),
        ui.box({ key: "analyzer-diag-metrics", cols: 2, gap: 8, w: "full" }, [
          metricTile("analyzer-diag-timeout", t("analyzerTimeout"), formatDuration(data.analyzer.timeoutMs), t("analyzerTimeoutHelp")),
          metricTile("analyzer-diag-cooldown", t("analyzerCooldown"), formatDuration(data.analyzer.cooldownMs), t("analyzerCooldownHelp")),
          metricTile("analyzer-diag-retries", t("analyzerRetries"), String(data.analyzer.maxRetries), t("analyzerRetriesHelp")),
          metricTile("analyzer-diag-maxchars", t("analyzerMaxChars"), String(data.analyzer.maxInputChars), t("analyzerMaxCharsHelp")),
        ]),
        diag.lastAnalysisError
          ? ui.text(t("analyzerLastError", { error: diag.lastAnalysisError }), {
              key: "analyzer-diag-last-error",
              size: 12,
              color: "status-danger",
              wrap: true,
              selectable: true,
            })
          : null,
      ]),
      ui.row({ key: "analyzer-chain-head", w: "full", justify: "between", align: "center", gap: 8, wrap: true }, [
        sectionLabel("analyzer-chain-title", t("analyzerChainTitle", { count: data.analyzer.chain.length })),
        ui.button({
          key: "analyzer-refresh",
          text: loading
            ? t("analyzerRefreshing")
            : refreshFeedback === "done"
              ? t("analyzerRefreshed")
              : t("analyzerRefresh"),
          icon: refreshFeedback === "done" ? "circle-check" : "refresh",
          variant: "outline",
          size: "small",
          loading,
          onPress: view.Handler(() => refreshAll()),
        }),
      ]),
      ui.col({ key: "analyzer-chain", gap: 10, w: "full" }, data.analyzer.chain.map((link, position) => {
        const status = statusByIndex.get(position) ?? statusByIndex.get(link.index)
        const healthy = !status || status.healthy
        const key = "analyzer-link-" + String(link.index)
        return card(key, [
          ui.row({ key: key + "-head", gap: 6, wrap: true, align: "center", w: "full" }, [
            badge(key + "-num", t("analyzerLinkNum", { index: link.index })),
            statusChip(
              key + "-status",
              healthy ? t("analyzerHealthy") : t("analyzerPausedLink"),
              healthy ? "success" : "warning",
              healthy ? "circle-check" : "clock",
              healthy ? t("analyzerStatusOkHelp") : t("analyzerStatusPausedHelp"),
            ),
            badge(key + "-backend", backendLabel(link.backend)),
            badge(key + "-model", link.model),
            status && status.failures > 0 ? badge(key + "-failures", t("analyzerFailures", { count: status.failures })) : null,
            status && status.retryAt ? badge(key + "-retry", t("analyzerRetryAfter", { date: formatDate(status.retryAt) })) : null,
          ]),
          ui.row({ key: key + "-details", gap: 12, wrap: true, w: "full" }, [
            ui.text(
              link.provider
                ? t("analyzerProvider", { value: link.provider })
                : t("analyzerBaseUrl", { value: link.baseUrl ?? "—" }),
              {
                key: key + "-endpoint",
                size: 12,
                color: "text-weak",
                wrap: true,
                selectable: true,
                grow: 1,
                minW: 0,
              },
            ),
            ui.text(t("analyzerTimeoutLine", { value: formatDuration(link.timeoutMs) }), {
              key: key + "-timeout",
              size: 12,
              color: "text-weak",
            }),
          ]),
          status && status.lastError
            ? ui.text(t("analyzerLinkError", { error: status.lastError }), {
                key: key + "-error",
                size: 12,
                color: "status-danger",
                wrap: true,
                selectable: true,
              })
            : null,
        ], { pad: 12 })
      })),
    ])
  }

  function settingsStatusRow(): UiNode | null {
    if (settingsStatus.kind === "idle") return null
    const text =
      settingsStatus.kind === "saving"
        ? t("settingsSaving")
        : settingsStatus.kind === "saved"
          ? t("settingsSaved")
          : t("settingsSaveError", { error: settingsStatus.error })
    return ui.row({ key: "settings-status", gap: 6, align: "center", w: "full" }, [
      ui.icon(
        settingsStatus.kind === "error" ? "warning" : settingsStatus.kind === "saved" ? "circle-check" : "clock",
        {
          key: "settings-status-icon",
          color:
            settingsStatus.kind === "error"
              ? "status-danger"
              : settingsStatus.kind === "saved"
                ? "status-success"
                : "text-weak",
        },
      ),
      ui.text(text, {
        key: "settings-status-text",
        size: 12,
        color: settingsStatus.kind === "error" ? "status-danger" : "text-weak",
        wrap: true,
      }),
    ])
  }

  function renderSettingsTab(view: View, data: MemoryOverview): UiNode {
    const cfg = data.config
    const uiCfg = cfg.ui ?? { recallStep: data.plugin.recallStep, language }
    const context = cfg.context ?? {}
    const indexing = cfg.indexing ?? {}
    const quality = cfg.quality ?? {}
    const privacy = cfg.privacy ?? {}
    const shares = context.shares ?? {}
    const update = (patch: SettingsPatch) => saveSettings(patch)
    return ui.col({ key: "tab-settings", gap: 12, w: "full" }, [
      settingsStatusRow(),
      ui.box({ key: "settings-two-cols", cols: 2, gap: 12, w: "full" }, [
        card("settings-main", [
          sectionLabel("settings-main-title", t("settingsMain")),
          settingInfoRow("settings-enabled", t("settingsEnabled"), formatBool(data.plugin.enabled)),
          settingInfoRow("settings-recall", t("settingsRecall"), recallLabel(uiCfg.recallStep), {
            help: t("helpRecallSetting"),
          }),
          settingSwitchRow(
            "settings-scope-global",
            t("settingsScopeGlobal"),
            t("helpScopeGlobalSetting"),
            !!cfg.scopes?.global,
            view.Handler((event) => update({ scopes: { global: !!event.checked } })),
          ),
          settingSwitchRow(
            "settings-scope-project",
            t("settingsScopeProject"),
            t("helpScopeProjectSetting"),
            !!cfg.scopes?.project,
            view.Handler((event) => update({ scopes: { project: !!event.checked } })),
          ),
          settingInfoRow("settings-project-id", t("settingsProjectId"), data.plugin.projectId ?? "—", { mono: true }),
          settingInfoRow("settings-dir", t("settingsDir"), data.plugin.directory, { mono: true }),
          settingInfoRow("settings-db", t("settingsDb"), data.plugin.databasePath, { mono: true }),
        ]),
        card("settings-context", [
          sectionLabel("settings-context-title", t("settingsContext")),
          settingSelectRow(
            "settings-budget",
            t("settingsBudget"),
            t("helpBudget"),
            String(context.budgetTokens ?? ""),
            numberSelectOptions(context.budgetTokens, [1000, 2000, 4000, 8000]),
            view.Handler((event) => update({ context: { budgetTokens: Number(event.value) } })),
          ),
          settingSelectRow(
            "settings-max-results",
            t("settingsMaxResults"),
            t("helpMaxResults"),
            String(context.maxResults ?? ""),
            numberSelectOptions(context.maxResults, [4, 8, 12, 20]),
            view.Handler((event) => update({ context: { maxResults: Number(event.value) } })),
          ),
          settingInfoRow("settings-share-memory", t("settingsShareMemory"), shares.memory),
          settingInfoRow("settings-share-knowledge", t("settingsShareKnowledge"), shares.knowledge),
          settingInfoRow("settings-share-originals", t("settingsShareOriginals"), shares.originals),
        ]),
        card("settings-indexing", [
          sectionLabel("settings-indexing-title", t("settingsIndexing")),
          settingSwitchRow(
            "settings-index-enabled",
            t("settingsIndexEnabled"),
            t("helpIndexingEnabled"),
            !!indexing.enabled,
            view.Handler((event) => update({ indexing: { enabled: !!event.checked } })),
          ),
          settingInfoRow("settings-chunk-chars", t("settingsChunkChars"), indexing.chunkChars),
          settingInfoRow("settings-max-messages", t("settingsMaxMessages"), indexing.maxMessagesPerSession),
          settingSelectRow(
            "settings-batch-size",
            t("settingsBatchSize"),
            t("helpBatchSize"),
            String(indexing.batchSize ?? ""),
            numberSelectOptions(indexing.batchSize, [1, 4, 8, 16]),
            view.Handler((event) => update({ indexing: { batchSize: Number(event.value) } })),
          ),
          settingSelectRow(
            "settings-max-batches",
            t("settingsMaxBatches"),
            t("helpMaxBatches"),
            String(indexing.maxBatchesPerRun ?? ""),
            numberSelectOptions(indexing.maxBatchesPerRun, [1, 2, 4, 8]),
            view.Handler((event) => update({ indexing: { maxBatchesPerRun: Number(event.value) } })),
          ),
          settingInfoRow("settings-min-messages", t("settingsMinMessages"), indexing.minMessages),
          settingInfoRow("settings-max-message-chars", t("settingsMaxMessageChars"), indexing.maxCharsPerMessage),
          settingSwitchRow(
            "settings-fetch-originals",
            t("settingsFetchOriginals"),
            t("helpFetchOriginals"),
            !!indexing.fetchOriginals,
            view.Handler((event) => update({ indexing: { fetchOriginals: !!event.checked } })),
          ),
          settingInfoRow("settings-original-chars", t("settingsOriginalChars"), indexing.originalChars),
        ]),
        card("settings-quality", [
          sectionLabel("settings-quality-title", t("settingsQuality")),
          settingSwitchRow(
            "settings-autosave",
            t("settingsAutosave"),
            t("helpAutoSave"),
            !!quality.autoSave,
            view.Handler((event) => update({ quality: { autoSave: !!event.checked } })),
          ),
          settingSelectRow(
            "settings-min-importance",
            t("settingsMinImportance"),
            t("helpMinImportance"),
            String(quality.minImportance ?? ""),
            numberSelectOptions(quality.minImportance, [1, 2, 3, 4, 5]),
            view.Handler((event) => update({ quality: { minImportance: Number(event.value) } })),
          ),
          settingInfoRow("settings-dedupe", t("settingsDedupe"), quality.dedupeThreshold),
          settingSwitchRow(
            "settings-keep-history",
            t("settingsKeepHistory"),
            t("helpKeepHistory"),
            !!quality.keepHistory,
            view.Handler((event) => update({ quality: { keepHistory: !!event.checked } })),
          ),
          settingSelectRow(
            "settings-prune-days",
            t("settingsPruneDays"),
            t("helpPruneDays"),
            String(quality.pruneAfterDays ?? ""),
            numberSelectOptions(quality.pruneAfterDays, [30, 60, 90, 180, 365]),
            view.Handler((event) => update({ quality: { pruneAfterDays: Number(event.value) } })),
          ),
          settingSelectRow(
            "settings-prune-importance",
            t("settingsPruneImportance"),
            t("helpPruneImportance"),
            String(quality.pruneMaxImportance ?? ""),
            numberSelectOptions(quality.pruneMaxImportance, [1, 2, 3, 4, 5]),
            view.Handler((event) => update({ quality: { pruneMaxImportance: Number(event.value) } })),
          ),
          settingSwitchRow(
            "settings-auto-prune",
            t("settingsAutoPrune"),
            t("helpAutoPrune"),
            !!quality.autoPrune,
            view.Handler((event) => update({ quality: { autoPrune: !!event.checked } })),
          ),
        ]),
      ]),
      ui.box({ key: "settings-bottom-cols", cols: 2, gap: 12, w: "full" }, [
        card("settings-privacy", [
          sectionLabel("settings-privacy-title", t("settingsPrivacy")),
          settingSwitchRow(
            "settings-privacy-redact",
            t("settingsPrivacyRedact"),
            t("helpRedact"),
            !!privacy.redact,
            view.Handler((event) => update({ privacy: { redact: !!event.checked } })),
          ),
          settingInfoRow("settings-privacy-sessions", t("settingsPrivacySessions"), formatList(privacy.excludedSessions), { mono: true }),
          settingInfoRow("settings-privacy-categories", t("settingsPrivacyCategories"), formatList(privacy.excludedCategories)),
          ui.text(t("settingsNote"), {
            key: "settings-privacy-note",
            size: 11,
            color: "text-weaker",
            wrap: true,
          }),
        ]),
        card("settings-logging", [
          sectionLabel("settings-logging-title", t("settingsLogging")),
          settingInfoRow("settings-log-level", t("settingsLogLevel"), cfg.logging?.level ?? "—"),
          settingInfoRow("settings-log-file", t("settingsLogFile"), cfg.logging?.file ?? t("none"), { mono: true }),
          settingInfoRow("settings-log-daily", t("settingsLogDaily"), formatBool(cfg.logging?.daily)),
          settingInfoRow("settings-log-keep", t("settingsLogKeep"), cfg.logging?.keepDays ?? 0),
          settingInfoRow(
            "settings-log-max-bytes",
            t("settingsLogMaxBytes"),
            formatBytes(Number(cfg.logging?.maxFileBytes ?? 0)),
          ),
        ]),
      ]),
      card("settings-categories", [
        sectionLabel("settings-categories-title", t("settingsCategories")),
        infoRow(
          "settings-cat-global",
          t("settingsCatGlobal"),
          data.categories.global.map((entry) => entry + " (" + categoryLabel(entry) + ")").join(", "),
        ),
        infoRow(
          "settings-cat-project",
          t("settingsCatProject"),
          data.categories.project.map((entry) => entry + " (" + categoryLabel(entry) + ")").join(", "),
        ),
        ui.text(t("settingsSecurityNote"), {
          key: "settings-security-note",
          size: 11,
          color: "text-weaker",
          wrap: true,
        }),
      ]),
      card("settings-reset", [
        sectionLabel("settings-reset-title", t("settingsReset")),
        ui.text(t("settingsResetDesc"), {
          key: "settings-reset-desc",
          size: 11,
          color: "text-weaker",
          wrap: true,
        }),
        ui.row({ key: "settings-reset-actions", gap: 8, align: "center", wrap: true }, [
          ui.button({
            key: "settings-reset-btn",
            text: t("settingsReset"),
            icon: "refresh",
            variant: "outline",
            size: "small",
            onPress: view.Handler(() => resetSettings()),
          }),
        ]),
      ]),
      card("settings-language", [
        sectionLabel("settings-language-title", t("settingsLanguageTitle")),
        ui.text(t("settingsLanguageDesc"), {
          key: "settings-language-desc",
          size: 11,
          color: "text-weaker",
          wrap: true,
        }),
        ui.row({ key: "settings-language-buttons", gap: 8, align: "center", wrap: true }, [
          ui.button({
            key: "settings-lang-uk",
            text: t("settingsLanguageUk"),
            variant: language === "uk" ? "contrast" : "ghost",
            size: "small",
            pressed: language === "uk",
            onPress: view.Handler(() => setLanguage("uk")),
          }),
          ui.button({
            key: "settings-lang-en",
            text: t("settingsLanguageEn"),
            variant: language === "en" ? "contrast" : "ghost",
            size: "small",
            pressed: language === "en",
            onPress: view.Handler(() => setLanguage("en")),
          }),
        ]),
      ]),
    ])
  }

  function renderHelpTab(): UiNode {
    return ui.col({ key: "tab-help", gap: 12, w: "full" }, [
      card("help-about", [
        sectionLabel("help-about-title", t("helpAboutTitle")),
        ui.text(t("helpAboutText"), { key: "help-about-text", size: 13, color: "text-base", wrap: true, lineHeight: 19 }),
        ui.text(t("helpAboutNote"), { key: "help-about-note", size: 12, color: "text-weak", wrap: true, lineHeight: 18 }),
        ui.text(t("helpAboutTip"), { key: "help-about-tip", size: 12, color: "text-weak", wrap: true, lineHeight: 18 }),
      ]),
      card("help-commands", [
        sectionLabel("help-commands-title", t("helpCommandsTitle")),
        ui.col({ key: "help-commands-list", gap: 6, w: "full" }, COMMANDS.map((command, index) => {
          const key = "help-command-" + String(index)
          return ui.row({ key, fill: "surface-2", radius: 8, pad: 10, gap: 12, align: "start", w: "full" }, [
            ui.text(command[0], {
              key: key + "-cmd",
              size: 12,
              color: "text-strong",
              mono: true,
              selectable: true,
              wrap: true,
              w: 220,
              shrink: true,
            }),
            ui.text(t(command[1]), { key: key + "-desc", size: 12, color: "text-weak", wrap: true, grow: 1, minW: 0 }),
          ])
        })),
      ]),
      card("help-refresh", [
        sectionLabel("help-refresh-title", t("helpRefreshTitle")),
        ui.text(t("helpRefreshText"), { key: "help-refresh-text", size: 12, color: "text-base", wrap: true }),
      ]),
    ])
  }

  function renderToolbar(view: View): UiNode {
    const loading = overviewState.tag === "loading" || refreshFeedback === "busy"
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
      w: "full",
    }, [
      ui.row(
        {
          key: "memory-tabs",
          gap: 2,
          align: "center",
          wrap: true,
          fill: "surface-1",
          border: "border-weak",
          radius: 10,
          pad: 3,
        },
        TABS.map((tab) =>
          ui.button({
            key: "memory-tab-btn-" + tab.id,
            text: t(tab.labelKey),
            icon: tab.icon,
            variant: activeTab === tab.id ? "contrast" : "ghost",
            size: "small",
            pressed: activeTab === tab.id,
            onPress: view.Handler(() => switchTab(tab.id)),
          }),
        ),
      ),
      ui.button({
        key: "memory-refresh-btn",
        text: loading ? t("refreshing") : refreshFeedback === "done" ? t("refreshed") : t("refresh"),
        icon: refreshFeedback === "done" ? "circle-check" : "refresh",
        variant: "outline",
        size: "small",
        loading,
        help: t("refreshHelp"),
        onPress: view.Handler(() => refreshAll()),
      }),
    ])
  }

  function renderDialogBody(view: View): UiNode {
    const state = overviewState
    if (!state.data) {
      if (state.tag === "error") return renderErrorState(view, state.error)
      return renderLoadingState()
    }
    const data = state.data
    const refreshError = state.tag === "error" ? errorBox("overview-refresh-error", state.error, () => loadOverview(), view) : null
    const content =
      activeTab === "overview"
        ? renderOverview(data)
        : activeTab === "memory"
          ? renderMemoryTab(view, data)
          : activeTab === "analyzer"
            ? renderAnalyzerTab(view, data)
            : activeTab === "settings"
              ? renderSettingsTab(view, data)
              : renderHelpTab()
    return ui.col({ key: "memory-tab-wrap-" + activeTab, gap: 12, w: "full" }, [refreshError, content])
  }

  function renderDialog(view: View): UiNode {
    return ui.frame(
      {
        key: "memory-dialog-root",
        direction: "col",
        w: "full",
        h: "full",
        gap: 0,
        focusReturn: "memory-dialog-trigger",
      },
      [
        ui.dialogHeader({
          key: "memory-dialog-header",
          title: t("dialogTitle"),
          description: t("dialogDescription"),
          closeLabel: t("closeLabel"),
        }),
        renderToolbar(view),
        ui.divider({ key: "memory-toolbar-divider" }),
        ui.col(
          {
            key: "memory-dialog-body",
            grow: 1,
            minH: 0,
            shrink: true,
            scrollY: true,
            px: 16,
            pt: 14,
            pb: 16,
            gap: 14,
            w: "full",
          },
          [renderDialogBody(view)],
        ),
      ],
    )
  }

  ctx.AddDialog({
    id: "overview",
    title: t("dialogTitle"),
    size: "x-large",
    render: (view) => view.Memo("memory-dialog-root", changed.Version(), () => renderDialog(view)),
  })

  ctx.AddCommand({
    id: "memory",
    title: t("commandTitle"),
    description: t("commandDescription"),
    keywords: "memory пам'ять stats статистика analyzer аналізатор sessions сесії conflicts конфлікти",
    group: t("commandGroup"),
    slash: { name: "memory", arguments: true },
    run: (input) => openFromCommand(input ?? ""),
  })

  sidebarContribution = ctx.AddSlot({
    id: "memory-sidebar",
    at: "sidebar.section",
    order: 1,
    render: (view) =>
      ui.row(
        {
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
          onPress: view.Handler(() => openFromCommand("")),
        },
        [
          ui.icon("brain", { key: "memory-sidebar-icon", size: 16, color: "#74777b", hoverGroupColor: "text-strong" }),
          ui.text(t("sidebarLabel"), { key: "memory-sidebar-label", size: 13, color: "#74777b", hoverGroupColor: "text-strong" }),
        ],
      ),
  })
})
