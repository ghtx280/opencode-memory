import {
  GLOBAL_CATEGORIES,
  PROJECT_CATEGORIES,
  type Category,
  type GlobalCategory,
  type ProjectCategory,
} from "../config"
import type { Scope } from "../memory/types"

export type FactAction = "add" | "update" | "delete"
export type FactImportance = 1 | 2 | 3 | 4 | 5

export interface AnalyzerFact {
  readonly content: string
  readonly category: Category
  readonly scope: Scope
  readonly importance: FactImportance
  readonly action: FactAction
  readonly key?: string
  readonly confidence: number
  readonly reason?: string
}

export interface AnalyzerQuery {
  readonly query: string
  readonly scope: Scope | "both"
}

export interface Analysis {
  readonly write: { readonly needed: boolean; readonly facts: readonly AnalyzerFact[] }
  readonly retrieve: { readonly needed: boolean; readonly queries: readonly AnalyzerQuery[] }
}

/** JSON Schema used for `response_format` on OpenAI-compatible backends. */
export const ANALYSIS_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["write", "retrieve"],
  properties: {
    write: {
      type: "object",
      additionalProperties: false,
      required: ["needed", "facts"],
      properties: {
        needed: { type: "boolean" },
        facts: {
          type: "array",
          maxItems: 8,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["content", "category", "scope", "importance", "action"],
            properties: {
              content: { type: "string" },
              category: { type: "string" },
              scope: { type: "string", enum: ["global", "project"] },
              importance: { type: "string", enum: ["low", "medium", "high"] },
              action: { type: "string", enum: ["add", "update", "delete"] },
              key: { type: "string" },
              confidence: { type: "number" },
              reason: { type: "string" },
            },
          },
        },
      },
    },
    retrieve: {
      type: "object",
      additionalProperties: false,
      required: ["needed", "queries"],
      properties: {
        needed: { type: "boolean" },
        queries: {
          type: "array",
          maxItems: 4,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["query", "scope"],
            properties: {
              query: { type: "string" },
              scope: { type: "string", enum: ["global", "project", "both"] },
            },
          },
        },
      },
    },
  },
} as const

/** Compact description embedded in the prompt for backends without structured output. */
export const ANALYSIS_SHAPE = `{
  "write": { "needed": boolean, "facts": [ {
      "content": string, "category": string, "scope": "global"|"project",
      "importance": "low"|"medium"|"high", "action": "add"|"update"|"delete",
      "key": string, "confidence": number, "reason": string
  } ] },
  "retrieve": { "needed": boolean, "queries": [ { "query": string, "scope": "global"|"project"|"both" } ] }
}`

const GLOBAL_SET = new Set<string>(GLOBAL_CATEGORIES)
const PROJECT_SET = new Set<string>(PROJECT_CATEGORIES)

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function asString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  if (trimmed === "") return undefined
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed
}

/**
 * Strips meta-commentary about corrections ("not X as previously recorded", "the user corrected…")
 * so a stored fact contains only its final value. The prompt forbids such phrasing; this is a
 * safety net for weaker models.
 */
export function sanitizeFactContent(value: string): string {
  return value
    .replace(
      /\s*[,;—-]?\s*(?:not|rather than|instead of)\s+[^.;]{1,120}?\s+as\s+(?:previously\s+)?(?:recorded|stated|said|mentioned)/gi,
      "",
    )
    .replace(/\s*[,;—-]?\s*(?:the user|user)\s+(?:corrected|updated|changed|fixed)\s+[^.;:]{1,120}/gi, "")
    .replace(
      /\s*[,;—-]?\s*а не\s+[^.;:]{1,120}?\s*,?\s*(?:як|що)\s+(?:раніше\s+)?(?:було|був|була|були)?/gi,
      "",
    )
    .replace(/\s*[,;—-]?\s*[^.;:]{0,40}?(?:виправив|уточнив|змінив)\s+[^.;:]{1,120}/gi, "")
    .replace(/^[\s,;:—–-]+/, "")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/[,;—-]\s*([.;])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim()
}

function asBoolean(value: unknown): boolean {
  return value === true
}

function normalizeScope(value: unknown): Scope | undefined {
  return value === "global" || value === "project" ? value : undefined
}

function normalizeQueryScope(value: unknown): Scope | "both" {
  return value === "global" || value === "project" ? value : "both"
}

function normalizeImportance(value: unknown): FactImportance {
  if (typeof value === "number" && Number.isFinite(value)) {
    const rounded = Math.round(value)
    if (rounded <= 1) return 1
    if (rounded >= 5) return 5
    return rounded as FactImportance
  }
  if (typeof value === "string") {
    const normalized = value.toLowerCase()
    if (normalized === "low") return 2
    if (normalized === "high") return 5
    if (normalized === "medium" || normalized === "normal") return 3
    const parsed = Number.parseInt(normalized, 10)
    if (Number.isFinite(parsed)) return normalizeImportance(parsed)
  }
  return 3
}

function normalizeAction(value: unknown): FactAction {
  return value === "update" || value === "delete" ? value : "add"
}

function normalizeCategory(value: unknown, scope: Scope): Category {
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase().replaceAll("_", "-").replaceAll(" ", "-")
    if (scope === "global" && GLOBAL_SET.has(normalized)) return normalized as GlobalCategory
    if (scope === "project" && PROJECT_SET.has(normalized)) return normalized as ProjectCategory
    // The model may answer with a category from the other scope; honour it and fix the scope.
    if (GLOBAL_SET.has(normalized)) return normalized as GlobalCategory
    if (PROJECT_SET.has(normalized)) return normalized as ProjectCategory
  }
  return "other"
}

function fixScope(category: Category, scope: Scope): Scope {
  if (GLOBAL_SET.has(category) && !PROJECT_SET.has(category)) return "global"
  if (PROJECT_SET.has(category) && !GLOBAL_SET.has(category)) return "project"
  return scope
}

function normalizeConfidence(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0.7
  if (value < 0) return 0
  if (value > 1) return value > 100 ? 1 : value / 100
  return value
}

function normalizeKey(value: unknown): string | undefined {
  const raw = asString(value, 80)
  if (!raw) return undefined
  return raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
}

function parseFacts(value: unknown): AnalyzerFact[] {
  if (!Array.isArray(value)) return []
  const facts: AnalyzerFact[] = []
  for (const item of value.slice(0, 8)) {
    if (!isRecord(item)) continue
    const rawContent = asString(item.content, 400)
    if (!rawContent) continue
    const content = sanitizeFactContent(rawContent)
    if (!content) continue
    const requestedScope = normalizeScope(item.scope) ?? "global"
    const category = normalizeCategory(item.category, requestedScope)
    const scope = fixScope(category, requestedScope)
    const key = normalizeKey(item.key)
    facts.push({
      content,
      category,
      scope,
      importance: normalizeImportance(item.importance),
      action: normalizeAction(item.action),
      confidence: normalizeConfidence(item.confidence),
      ...(key ? { key } : {}),
      ...(asString(item.reason, 200) ? { reason: asString(item.reason, 200) as string } : {}),
    })
  }
  return facts
}

function parseQueries(value: unknown): AnalyzerQuery[] {
  if (!Array.isArray(value)) return []
  const queries: AnalyzerQuery[] = []
  for (const item of value.slice(0, 4)) {
    if (!isRecord(item)) continue
    const query = asString(item.query, 200)
    if (!query) continue
    queries.push({ query, scope: normalizeQueryScope(item.scope) })
  }
  return queries
}

/** Validates an already-parsed value. Returns `null` when the shape is unusable. */
export function validateAnalysis(value: unknown): Analysis | null {
  if (!isRecord(value)) return null
  const write = isRecord(value.write) ? value.write : {}
  const retrieve = isRecord(value.retrieve) ? value.retrieve : {}
  const writeNeeded = asBoolean(write.needed)
  const retrieveNeeded = asBoolean(retrieve.needed)
  return {
    write: { needed: writeNeeded, facts: writeNeeded ? parseFacts(write.facts) : [] },
    retrieve: { needed: retrieveNeeded, queries: retrieveNeeded ? parseQueries(retrieve.queries) : [] },
  }
}

/** Extracts the first JSON object from a model answer and validates it. */
export function parseAnalysis(text: string): Analysis | null {
  if (typeof text !== "string" || text.trim() === "") return null
  const cleaned = text
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim()

  const candidates: string[] = [cleaned]
  const start = cleaned.indexOf("{")
  const end = cleaned.lastIndexOf("}")
  if (start >= 0 && end > start) candidates.push(cleaned.slice(start, end + 1))

  for (const candidate of candidates) {
    try {
      return validateAnalysis(JSON.parse(candidate))
    } catch {
      // Try the next candidate.
    }
  }
  return null
}
