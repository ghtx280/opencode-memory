import { homedir } from "node:os"
import { join } from "node:path"

export type LogLevel = "silent" | "error" | "warn" | "info" | "debug"

/**
 * One link of the analyzer fallback chain.
 *
 * `opencode` uses OpenCode's own providers and credentials through
 * `ctx.experimental.generate.text`, so the plugin never needs an API key.
 * `openai-compatible` calls an OpenAI-compatible endpoint directly and is the
 * escape hatch when the OpenCode generation API is unavailable.
 */
export type AnalyzerEntry =
  | {
      readonly backend: "opencode"
      readonly provider: string
      readonly model: string
      readonly timeoutMs?: number
    }
  | {
      readonly backend: "openai-compatible"
      readonly baseUrl: string
      readonly model: string
      readonly apiKeyEnv?: string
      readonly apiKey?: string
      readonly structuredOutput?: "json_schema" | "json_object" | "none"
      readonly timeoutMs?: number
    }

export interface MemoryConfig {
  readonly enabled: boolean
  readonly database: {
    readonly path: string
  }
  readonly scopes: {
    readonly global: boolean
    readonly project: boolean
  }
  readonly analyzer: {
    readonly chain: readonly AnalyzerEntry[]
    readonly timeoutMs: number
    readonly cooldownMs: number
    readonly maxRetries: number
    readonly maxInputChars: number
  }
  readonly context: {
    readonly budgetTokens: number
    readonly maxResults: number
    readonly shares: {
      readonly memory: number
      readonly knowledge: number
      readonly originals: number
    }
  }
  readonly indexing: {
    readonly enabled: boolean
    readonly chunkChars: number
    readonly maxMessagesPerSession: number
    readonly batchSize: number
    readonly maxBatchesPerRun: number
    readonly minMessages: number
    readonly maxCharsPerMessage: number
    readonly fetchOriginals: boolean
    readonly originalChars: number
  }
  readonly quality: {
    readonly autoSave: boolean
    readonly minImportance: number
    readonly dedupeThreshold: number
    /** Keep superseded/deleted rows and their old content. Off by default: a replaced fact disappears. */
    readonly keepHistory: boolean
    readonly pruneAfterDays: number
    readonly pruneMaxImportance: number
    readonly autoPrune: boolean
  }
  readonly privacy: {
    readonly redact: boolean
    readonly excludedSessions: readonly string[]
    readonly excludedCategories: readonly string[]
  }
  readonly ui: {
    readonly recallStep: "off" | "tool" | "synthetic"
    readonly language: "uk" | "en"
  }
  readonly logging: {
    readonly level: LogLevel
    /** Log file path or directory. Without it the logger only writes to the console. */
    readonly file?: string
    /** Write one file per local day and clean up old files. */
    readonly daily: boolean
    /** How many daily files to keep. 0 keeps them forever. */
    readonly keepDays: number
    /** Stop appending to a file after this many bytes. 0 disables the cap. */
    readonly maxFileBytes: number
  }
}

export const GLOBAL_CATEGORIES = [
  "identity",
  "preferences",
  "technical",
  "personal",
  "goals",
  "other",
] as const

export const PROJECT_CATEGORIES = [
  "architecture",
  "technical-decisions",
  "dependencies",
  "configuration",
  "conventions",
  "todo",
  "bugs-solutions",
  "other",
] as const

export type GlobalCategory = (typeof GLOBAL_CATEGORIES)[number]
export type ProjectCategory = (typeof PROJECT_CATEGORIES)[number]
export type Category = GlobalCategory | ProjectCategory

export const DEFAULT_CHAIN: readonly AnalyzerEntry[] = [
  { backend: "opencode", provider: "kilo", model: "baidu/ernie-5.5-flash-preview:free", timeoutMs: 15_000 },
  { backend: "opencode", provider: "kilo", model: "nvidia/nemotron-3.5-lightning:free", timeoutMs: 15_000 },
  { backend: "opencode", provider: "openrouter", model: "baidu/ernie-5.5-flash-preview:free", timeoutMs: 15_000 },
  { backend: "opencode", provider: "opencode", model: "deepseek-v4.1-flash-free", timeoutMs: 20_000 },
  {
    backend: "openai-compatible",
    baseUrl: "https://ai-gateway.kilo.ai/api/v1",
    model: "baidu/ernie-5.5-flash-preview:free",
    structuredOutput: "json_schema",
    timeoutMs: 20_000,
  },
]

export function defaultDatabasePath(): string {
  const dataHome = process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share")
  return join(dataHome, "opencode", "memory", "memory.db")
}

export const DEFAULT_CONFIG: MemoryConfig = {
  enabled: true,
  database: { path: defaultDatabasePath() },
  scopes: { global: true, project: true },
  analyzer: {
    chain: DEFAULT_CHAIN,
    timeoutMs: 8_000,
    cooldownMs: 5 * 60_000,
    maxRetries: 1,
    maxInputChars: 2_000,
  },
  context: {
    budgetTokens: 2_000,
    maxResults: 8,
    shares: { memory: 0.5, knowledge: 0.35, originals: 0.15 },
  },
  indexing: {
    enabled: true,
    chunkChars: 1_200,
    maxMessagesPerSession: 200,
    batchSize: 8,
    maxBatchesPerRun: 4,
    minMessages: 2,
    maxCharsPerMessage: 1_200,
    fetchOriginals: true,
    originalChars: 600,
  },
  quality: {
    autoSave: true,
    minImportance: 2,
    dedupeThreshold: 0.85,
    keepHistory: false,
    pruneAfterDays: 90,
    pruneMaxImportance: 2,
    autoPrune: false,
  },
  privacy: { redact: true, excludedSessions: [], excludedCategories: [] },
  ui: { recallStep: "tool", language: "uk" },
  logging: {
    level: "info",
    daily: true,
    keepDays: 14,
    maxFileBytes: 5 * 1024 * 1024,
  },
}

type Warn = (message: string) => void

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function readRecord(value: unknown, key: string, warn: Warn): Record<string, unknown> {
  if (value === undefined) return {}
  if (!isRecord(value)) {
    warn(`"${key}" must be an object; using defaults`)
    return {}
  }
  return value
}

function readString(value: unknown, fallback: string, label: string, warn: Warn): string {
  if (value === undefined) return fallback
  if (typeof value !== "string" || value.trim() === "") {
    warn(`"${label}" must be a non-empty string; using default`)
    return fallback
  }
  return value
}

function readOptionalString(value: unknown, label: string, warn: Warn): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "string" || value.trim() === "") {
    warn(`"${label}" must be a non-empty string; ignored`)
    return undefined
  }
  return value
}

function readNumber(value: unknown, fallback: number, label: string, warn: Warn, min?: number): number {
  if (value === undefined) return fallback
  if (typeof value !== "number" || !Number.isFinite(value) || (min !== undefined && value < min)) {
    warn(`"${label}" must be a number${min === undefined ? "" : ` >= ${min}`}; using default`)
    return fallback
  }
  return value
}

function readBoolean(value: unknown, fallback: boolean, label: string, warn: Warn): boolean {
  if (value === undefined) return fallback
  if (typeof value !== "boolean") {
    warn(`"${label}" must be a boolean; using default`)
    return fallback
  }
  return value
}

function readStringArray(value: unknown, fallback: readonly string[], label: string, warn: Warn): readonly string[] {
  if (value === undefined) return fallback
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    warn(`"${label}" must be an array of strings; using default`)
    return fallback
  }
  return value as string[]
}

function readChain(value: unknown, warn: Warn): readonly AnalyzerEntry[] {
  if (value === undefined) return DEFAULT_CHAIN
  if (!Array.isArray(value) || value.length === 0) {
    warn(`"analyzer.chain" must be a non-empty array; using default chain`)
    return DEFAULT_CHAIN
  }
  const chain: AnalyzerEntry[] = []
  for (const [index, item] of value.entries()) {
    if (!isRecord(item)) {
      warn(`"analyzer.chain[${index}]" must be an object; skipped`)
      continue
    }
    const backend = item.backend
    if (backend === "opencode") {
      const provider = item.provider
      const model = item.model
      if (typeof provider !== "string" || provider === "" || typeof model !== "string" || model === "") {
        warn(`"analyzer.chain[${index}]" needs provider and model; skipped`)
        continue
      }
      const entry: AnalyzerEntry = {
        backend: "opencode",
        provider,
        model,
        ...(typeof item.timeoutMs === "number" ? { timeoutMs: item.timeoutMs } : {}),
      }
      chain.push(entry)
      continue
    }
    if (backend === "openai-compatible") {
      const baseUrl = item.baseUrl
      const model = item.model
      if (typeof baseUrl !== "string" || baseUrl === "" || typeof model !== "string" || model === "") {
        warn(`"analyzer.chain[${index}]" needs baseUrl and model; skipped`)
        continue
      }
      const structured = item.structuredOutput
      const entry: AnalyzerEntry = {
        backend: "openai-compatible",
        baseUrl,
        model,
        ...(typeof item.apiKeyEnv === "string" ? { apiKeyEnv: item.apiKeyEnv } : {}),
        ...(typeof item.apiKey === "string" ? { apiKey: item.apiKey } : {}),
        ...(structured === "json_schema" || structured === "json_object" || structured === "none"
          ? { structuredOutput: structured }
          : {}),
        ...(typeof item.timeoutMs === "number" ? { timeoutMs: item.timeoutMs } : {}),
      }
      chain.push(entry)
      continue
    }
    warn(`"analyzer.chain[${index}]" has an unknown backend; skipped`)
  }
  if (chain.length === 0) {
    warn(`"analyzer.chain" had no valid entries; using default chain`)
    return DEFAULT_CHAIN
  }
  return chain
}

function readShares(value: unknown, warn: Warn): { memory: number; knowledge: number; originals: number } {
  const fallback = DEFAULT_CONFIG.context.shares
  if (value === undefined) return fallback
  if (!isRecord(value)) {
    warn(`"context.shares" must be an object; using defaults`)
    return fallback
  }
  const read = (key: "memory" | "knowledge" | "originals"): number => {
    const raw = value[key]
    if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) return fallback[key]
    return raw
  }
  const memory = read("memory")
  const knowledge = read("knowledge")
  const originals = read("originals")
  const sum = memory + knowledge + originals
  if (sum <= 0) {
    warn(`"context.shares" must have a positive sum; using defaults`)
    return fallback
  }
  return { memory: memory / sum, knowledge: knowledge / sum, originals: originals / sum }
}

/**
 * Reads the plugin's `options` from `opencode.json` and applies defaults.
 * Invalid values never throw: they produce a warning and fall back to the default.
 */
export function loadConfig(options: Record<string, unknown>, warn: Warn = () => {}): MemoryConfig {
  const root = readRecord(options, "options", warn)
  const database = readRecord(root.database, "database", warn)
  const scopes = readRecord(root.scopes, "scopes", warn)
  const analyzer = readRecord(root.analyzer, "analyzer", warn)
  const context = readRecord(root.context, "context", warn)
  const indexing = readRecord(root.indexing, "indexing", warn)
  const quality = readRecord(root.quality, "quality", warn)
  const privacy = readRecord(root.privacy, "privacy", warn)
  const ui = readRecord(root.ui, "ui", warn)
  const logging = readRecord(root.logging, "logging", warn)

  const level = logging.level
  const validLevels: readonly LogLevel[] = ["silent", "error", "warn", "info", "debug"]

  return {
    enabled: readBoolean(root.enabled, DEFAULT_CONFIG.enabled, "enabled", warn),
    database: {
      path: readString(database.path, DEFAULT_CONFIG.database.path, "database.path", warn),
    },
    scopes: {
      global: readBoolean(scopes.global, DEFAULT_CONFIG.scopes.global, "scopes.global", warn),
      project: readBoolean(scopes.project, DEFAULT_CONFIG.scopes.project, "scopes.project", warn),
    },
    analyzer: {
      chain: readChain(analyzer.chain, warn),
      timeoutMs: readNumber(analyzer.timeoutMs, DEFAULT_CONFIG.analyzer.timeoutMs, "analyzer.timeoutMs", warn, 100),
      cooldownMs: readNumber(analyzer.cooldownMs, DEFAULT_CONFIG.analyzer.cooldownMs, "analyzer.cooldownMs", warn, 0),
      maxRetries: readNumber(analyzer.maxRetries, DEFAULT_CONFIG.analyzer.maxRetries, "analyzer.maxRetries", warn, 0),
      maxInputChars: readNumber(analyzer.maxInputChars, DEFAULT_CONFIG.analyzer.maxInputChars, "analyzer.maxInputChars", warn, 100),
    },
    context: {
      budgetTokens: readNumber(context.budgetTokens, DEFAULT_CONFIG.context.budgetTokens, "context.budgetTokens", warn, 200),
      maxResults: readNumber(context.maxResults, DEFAULT_CONFIG.context.maxResults, "context.maxResults", warn, 1),
      shares: readShares(context.shares, warn),
    },
    indexing: {
      enabled: readBoolean(indexing.enabled, DEFAULT_CONFIG.indexing.enabled, "indexing.enabled", warn),
      chunkChars: readNumber(indexing.chunkChars, DEFAULT_CONFIG.indexing.chunkChars, "indexing.chunkChars", warn, 200),
      maxMessagesPerSession: readNumber(
        indexing.maxMessagesPerSession,
        DEFAULT_CONFIG.indexing.maxMessagesPerSession,
        "indexing.maxMessagesPerSession",
        warn,
        10,
      ),
      batchSize: readNumber(indexing.batchSize, DEFAULT_CONFIG.indexing.batchSize, "indexing.batchSize", warn, 1),
      maxBatchesPerRun: readNumber(
        indexing.maxBatchesPerRun,
        DEFAULT_CONFIG.indexing.maxBatchesPerRun,
        "indexing.maxBatchesPerRun",
        warn,
        1,
      ),
      minMessages: readNumber(indexing.minMessages, DEFAULT_CONFIG.indexing.minMessages, "indexing.minMessages", warn, 1),
      maxCharsPerMessage: readNumber(
        indexing.maxCharsPerMessage,
        DEFAULT_CONFIG.indexing.maxCharsPerMessage,
        "indexing.maxCharsPerMessage",
        warn,
        200,
      ),
      fetchOriginals: readBoolean(
        indexing.fetchOriginals,
        DEFAULT_CONFIG.indexing.fetchOriginals,
        "indexing.fetchOriginals",
        warn,
      ),
      originalChars: readNumber(
        indexing.originalChars,
        DEFAULT_CONFIG.indexing.originalChars,
        "indexing.originalChars",
        warn,
        100,
      ),
    },
    quality: {
      autoSave: readBoolean(quality.autoSave, DEFAULT_CONFIG.quality.autoSave, "quality.autoSave", warn),
      minImportance: readNumber(quality.minImportance, DEFAULT_CONFIG.quality.minImportance, "quality.minImportance", warn, 1),
      dedupeThreshold: readNumber(
        quality.dedupeThreshold,
        DEFAULT_CONFIG.quality.dedupeThreshold,
        "quality.dedupeThreshold",
        warn,
        0,
      ),
      keepHistory: readBoolean(quality.keepHistory, DEFAULT_CONFIG.quality.keepHistory, "quality.keepHistory", warn),
      pruneAfterDays: readNumber(
        quality.pruneAfterDays,
        DEFAULT_CONFIG.quality.pruneAfterDays,
        "quality.pruneAfterDays",
        warn,
        1,
      ),
      pruneMaxImportance: readNumber(
        quality.pruneMaxImportance,
        DEFAULT_CONFIG.quality.pruneMaxImportance,
        "quality.pruneMaxImportance",
        warn,
        1,
      ),
      autoPrune: readBoolean(quality.autoPrune, DEFAULT_CONFIG.quality.autoPrune, "quality.autoPrune", warn),
    },
    privacy: {
      redact: readBoolean(privacy.redact, DEFAULT_CONFIG.privacy.redact, "privacy.redact", warn),
      excludedSessions: readStringArray(
        privacy.excludedSessions,
        DEFAULT_CONFIG.privacy.excludedSessions,
        "privacy.excludedSessions",
        warn,
      ),
      excludedCategories: readStringArray(
        privacy.excludedCategories,
        DEFAULT_CONFIG.privacy.excludedCategories,
        "privacy.excludedCategories",
        warn,
      ),
    },
    ui: {
      recallStep: ui.recallStep === "off" || ui.recallStep === "synthetic" ? ui.recallStep : "tool",
      language: ui.language === "en" ? "en" : "uk",
    },
    logging: {
      level: typeof level === "string" && (validLevels as readonly string[]).includes(level) ? (level as LogLevel) : "info",
      ...(readOptionalString(logging.file, "logging.file", warn)
        ? { file: readOptionalString(logging.file, "logging.file", warn) as string }
        : {}),
      daily: readBoolean(logging.daily, DEFAULT_CONFIG.logging.daily, "logging.daily", warn),
      keepDays: readNumber(logging.keepDays, DEFAULT_CONFIG.logging.keepDays, "logging.keepDays", warn, 0),
      maxFileBytes: readNumber(logging.maxFileBytes, DEFAULT_CONFIG.logging.maxFileBytes, "logging.maxFileBytes", warn, 0),
    },
  }
}
