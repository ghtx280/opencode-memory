import type { MemoryConfig } from "./config"
import type { MemoryDatabase } from "./db/database"

const SETTINGS_KEY = "config_overrides"

export interface SettingsPatch {
  readonly ui?: {
    readonly language?: "uk" | "en"
  }
  readonly scopes?: {
    readonly global?: boolean
    readonly project?: boolean
  }
  readonly context?: {
    readonly budgetTokens?: number
    readonly maxResults?: number
  }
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
  readonly privacy?: {
    readonly redact?: boolean
  }
}

export type ParseSettingsResult =
  | { readonly ok: true; readonly patch: SettingsPatch }
  | { readonly ok: false; readonly error: string }

type Warn = (message: string) => void

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * Deep-merges persisted settings overrides over the options from opencode.json.
 * Arrays and scalars from the override replace the base value.
 */
export function mergeOptions(
  base: Readonly<Record<string, unknown>>,
  overrides: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(overrides)) {
    const existing = result[key]
    if (isRecord(existing) && isRecord(value)) {
      result[key] = mergeOptions(existing, value)
    } else {
      result[key] = value
    }
  }
  return result
}

/** Reads GUI-edited settings overrides from the memory database's kv table. */
export function readSettingsOverrides(database: MemoryDatabase): Record<string, unknown> {
  const row = database.get<{ value: string }>("SELECT value FROM kv WHERE key = ?", SETTINGS_KEY)
  if (!row) return {}
  try {
    const parsed: unknown = JSON.parse(row.value)
    return isRecord(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/** Persists GUI-edited settings overrides into the memory database's kv table. */
export async function writeSettingsOverrides(
  database: MemoryDatabase,
  overrides: Readonly<Record<string, unknown>>,
): Promise<void> {
  const value = JSON.stringify(overrides)
  await database.tx(() => {
    database.run(
      "INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      SETTINGS_KEY,
      value,
    )
  })
}

/** Removes persisted GUI overrides, falling back to opencode.json on next start. */
export async function clearSettingsOverrides(database: MemoryDatabase): Promise<void> {
  await database.tx(() => {
    database.run("DELETE FROM kv WHERE key = ?", SETTINGS_KEY)
  })
}

function readBooleanField(
  source: Record<string, unknown>,
  key: string,
  label: string,
  errors: string[],
): boolean | undefined {
  const value = source[key]
  if (value === undefined) return undefined
  if (typeof value !== "boolean") {
    errors.push(`${label} must be a boolean`)
    return undefined
  }
  return value
}

function readNumberField(
  source: Record<string, unknown>,
  key: string,
  label: string,
  errors: string[],
  options: { min: number; max: number; integer?: boolean },
): number | undefined {
  const value = source[key]
  if (value === undefined) return undefined
  if (typeof value !== "number" || !Number.isFinite(value)) {
    errors.push(`${label} must be a number`)
    return undefined
  }
  if (options.integer && !Number.isInteger(value)) {
    errors.push(`${label} must be an integer`)
    return undefined
  }
  if (value < options.min || value > options.max) {
    errors.push(`${label} must be between ${options.min} and ${options.max}`)
    return undefined
  }
  return value
}

function readSection(input: Record<string, unknown>, key: string, errors: string[]): Record<string, unknown> | undefined {
  const value = input[key]
  if (value === undefined) return undefined
  if (!isRecord(value)) {
    errors.push(`"${key}" must be an object`)
    return undefined
  }
  return value
}

/** Validates a patch from the GUI before it is saved or applied. */
export function parseSettingsPatch(input: unknown): ParseSettingsResult {
  if (!isRecord(input)) return { ok: false, error: "Settings patch must be an object" }

  const allowedTop = new Set(["ui", "scopes", "context", "indexing", "quality", "privacy"])
  for (const key of Object.keys(input)) {
    if (!allowedTop.has(key)) return { ok: false, error: `Unknown settings section: ${key}` }
  }

  const errors: string[] = []
  let ui: SettingsPatch["ui"]
  const uiInput = readSection(input, "ui", errors)
  if (uiInput) {
    const allowed = new Set(["language"])
    for (const key of Object.keys(uiInput)) {
      if (!allowed.has(key)) errors.push(`Unknown ui setting: ${key}`)
    }
    if (uiInput.language !== undefined) {
      if (uiInput.language !== "uk" && uiInput.language !== "en") errors.push("ui.language must be 'uk' or 'en'")
      else ui = { language: uiInput.language }
    }
  }

  let scopes: SettingsPatch["scopes"]
  const scopesInput = readSection(input, "scopes", errors)
  if (scopesInput) {
    const allowed = new Set(["global", "project"])
    for (const key of Object.keys(scopesInput)) {
      if (!allowed.has(key)) errors.push(`Unknown scopes setting: ${key}`)
    }
    const global = readBooleanField(scopesInput, "global", "scopes.global", errors)
    const project = readBooleanField(scopesInput, "project", "scopes.project", errors)
    if (global !== undefined || project !== undefined) {
      scopes = {
        ...(global !== undefined ? { global } : {}),
        ...(project !== undefined ? { project } : {}),
      }
    }
  }

  let context: SettingsPatch["context"]
  const contextInput = readSection(input, "context", errors)
  if (contextInput) {
    const allowed = new Set(["budgetTokens", "maxResults"])
    for (const key of Object.keys(contextInput)) {
      if (!allowed.has(key)) errors.push(`Unknown context setting: ${key}`)
    }
    const budgetTokens = readNumberField(contextInput, "budgetTokens", "context.budgetTokens", errors, {
      min: 200,
      max: 200_000,
      integer: true,
    })
    const maxResults = readNumberField(contextInput, "maxResults", "context.maxResults", errors, {
      min: 1,
      max: 100,
      integer: true,
    })
    if (budgetTokens !== undefined || maxResults !== undefined) {
      context = {
        ...(budgetTokens !== undefined ? { budgetTokens } : {}),
        ...(maxResults !== undefined ? { maxResults } : {}),
      }
    }
  }

  let indexing: SettingsPatch["indexing"]
  const indexingInput = readSection(input, "indexing", errors)
  if (indexingInput) {
    const allowed = new Set(["enabled", "fetchOriginals", "batchSize", "maxBatchesPerRun"])
    for (const key of Object.keys(indexingInput)) {
      if (!allowed.has(key)) errors.push(`Unknown indexing setting: ${key}`)
    }
    const enabled = readBooleanField(indexingInput, "enabled", "indexing.enabled", errors)
    const fetchOriginals = readBooleanField(indexingInput, "fetchOriginals", "indexing.fetchOriginals", errors)
    const batchSize = readNumberField(indexingInput, "batchSize", "indexing.batchSize", errors, {
      min: 1,
      max: 100,
      integer: true,
    })
    const maxBatchesPerRun = readNumberField(
      indexingInput,
      "maxBatchesPerRun",
      "indexing.maxBatchesPerRun",
      errors,
      { min: 1, max: 100, integer: true },
    )
    if (
      enabled !== undefined ||
      fetchOriginals !== undefined ||
      batchSize !== undefined ||
      maxBatchesPerRun !== undefined
    ) {
      indexing = {
        ...(enabled !== undefined ? { enabled } : {}),
        ...(fetchOriginals !== undefined ? { fetchOriginals } : {}),
        ...(batchSize !== undefined ? { batchSize } : {}),
        ...(maxBatchesPerRun !== undefined ? { maxBatchesPerRun } : {}),
      }
    }
  }

  let quality: SettingsPatch["quality"]
  const qualityInput = readSection(input, "quality", errors)
  if (qualityInput) {
    const allowed = new Set([
      "autoSave",
      "minImportance",
      "keepHistory",
      "autoPrune",
      "pruneAfterDays",
      "pruneMaxImportance",
    ])
    for (const key of Object.keys(qualityInput)) {
      if (!allowed.has(key)) errors.push(`Unknown quality setting: ${key}`)
    }
    const autoSave = readBooleanField(qualityInput, "autoSave", "quality.autoSave", errors)
    const minImportance = readNumberField(qualityInput, "minImportance", "quality.minImportance", errors, {
      min: 1,
      max: 5,
      integer: true,
    })
    const keepHistory = readBooleanField(qualityInput, "keepHistory", "quality.keepHistory", errors)
    const autoPrune = readBooleanField(qualityInput, "autoPrune", "quality.autoPrune", errors)
    const pruneAfterDays = readNumberField(qualityInput, "pruneAfterDays", "quality.pruneAfterDays", errors, {
      min: 1,
      max: 3650,
      integer: true,
    })
    const pruneMaxImportance = readNumberField(
      qualityInput,
      "pruneMaxImportance",
      "quality.pruneMaxImportance",
      errors,
      { min: 1, max: 5, integer: true },
    )
    if (
      autoSave !== undefined ||
      minImportance !== undefined ||
      keepHistory !== undefined ||
      autoPrune !== undefined ||
      pruneAfterDays !== undefined ||
      pruneMaxImportance !== undefined
    ) {
      quality = {
        ...(autoSave !== undefined ? { autoSave } : {}),
        ...(minImportance !== undefined ? { minImportance } : {}),
        ...(keepHistory !== undefined ? { keepHistory } : {}),
        ...(autoPrune !== undefined ? { autoPrune } : {}),
        ...(pruneAfterDays !== undefined ? { pruneAfterDays } : {}),
        ...(pruneMaxImportance !== undefined ? { pruneMaxImportance } : {}),
      }
    }
  }

  let privacy: SettingsPatch["privacy"]
  const privacyInput = readSection(input, "privacy", errors)
  if (privacyInput) {
    const allowed = new Set(["redact"])
    for (const key of Object.keys(privacyInput)) {
      if (!allowed.has(key)) errors.push(`Unknown privacy setting: ${key}`)
    }
    const redact = readBooleanField(privacyInput, "redact", "privacy.redact", errors)
    if (redact !== undefined) privacy = { redact }
  }

  if (errors.length > 0) return { ok: false, error: errors.join("; ") }

  const patch: SettingsPatch = {
    ...(ui ? { ui } : {}),
    ...(scopes ? { scopes } : {}),
    ...(context ? { context } : {}),
    ...(indexing ? { indexing } : {}),
    ...(quality ? { quality } : {}),
    ...(privacy ? { privacy } : {}),
  }
  return { ok: true, patch }
}

interface MutableConfig {
  ui: { recallStep: "off" | "tool" | "synthetic"; language: "uk" | "en" }
  scopes: { global: boolean; project: boolean }
  context: { budgetTokens: number; maxResults: number; shares: { memory: number; knowledge: number; originals: number } }
  indexing: {
    enabled: boolean
    chunkChars: number
    maxMessagesPerSession: number
    batchSize: number
    maxBatchesPerRun: number
    minMessages: number
    maxCharsPerMessage: number
    fetchOriginals: boolean
    originalChars: number
  }
  quality: {
    autoSave: boolean
    minImportance: number
    dedupeThreshold: number
    keepHistory: boolean
    pruneAfterDays: number
    pruneMaxImportance: number
    autoPrune: boolean
  }
  privacy: { redact: boolean; excludedSessions: readonly string[]; excludedCategories: readonly string[] }
}

/** Applies a validated patch to the live config object shared by all plugin components. */
export function applySettingsPatch(config: MemoryConfig, patch: SettingsPatch): void {
  const target = config as unknown as MutableConfig
  if (patch.ui?.language) target.ui.language = patch.ui.language
  if (patch.scopes?.global !== undefined) target.scopes.global = patch.scopes.global
  if (patch.scopes?.project !== undefined) target.scopes.project = patch.scopes.project
  if (patch.context?.budgetTokens !== undefined) target.context.budgetTokens = patch.context.budgetTokens
  if (patch.context?.maxResults !== undefined) target.context.maxResults = patch.context.maxResults
  if (patch.indexing?.enabled !== undefined) target.indexing.enabled = patch.indexing.enabled
  if (patch.indexing?.fetchOriginals !== undefined) target.indexing.fetchOriginals = patch.indexing.fetchOriginals
  if (patch.indexing?.batchSize !== undefined) target.indexing.batchSize = patch.indexing.batchSize
  if (patch.indexing?.maxBatchesPerRun !== undefined) target.indexing.maxBatchesPerRun = patch.indexing.maxBatchesPerRun
  if (patch.quality?.autoSave !== undefined) target.quality.autoSave = patch.quality.autoSave
  if (patch.quality?.minImportance !== undefined) target.quality.minImportance = patch.quality.minImportance
  if (patch.quality?.keepHistory !== undefined) target.quality.keepHistory = patch.quality.keepHistory
  if (patch.quality?.autoPrune !== undefined) target.quality.autoPrune = patch.quality.autoPrune
  if (patch.quality?.pruneAfterDays !== undefined) target.quality.pruneAfterDays = patch.quality.pruneAfterDays
  if (patch.quality?.pruneMaxImportance !== undefined) {
    target.quality.pruneMaxImportance = patch.quality.pruneMaxImportance
  }
  if (patch.privacy?.redact !== undefined) target.privacy.redact = patch.privacy.redact
}
