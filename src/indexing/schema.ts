import type { TopicKind } from "./knowledge"

export interface IndexFact {
  readonly content: string
  readonly kind: TopicKind
  readonly rationale?: string
}

export interface IndexItem {
  readonly messageId: string
  readonly summary: string
  readonly facts: readonly IndexFact[]
}

export interface IndexAnalysis {
  readonly session: { readonly summary: string; readonly topics: readonly string[] }
  readonly items: readonly IndexItem[]
}

export const INDEX_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["session", "items"],
  properties: {
    session: {
      type: "object",
      additionalProperties: false,
      required: ["summary", "topics"],
      properties: {
        summary: { type: "string" },
        topics: { type: "array", maxItems: 8, items: { type: "string" } },
      },
    },
    items: {
      type: "array",
      maxItems: 12,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["messageId", "summary", "facts"],
        properties: {
          messageId: { type: "string" },
          summary: { type: "string" },
          facts: {
            type: "array",
            maxItems: 4,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["content", "kind"],
              properties: {
                content: { type: "string" },
                kind: { type: "string", enum: ["topic", "fact", "decision", "conclusion"] },
                rationale: { type: "string" },
              },
            },
          },
        },
      },
    },
  },
} as const

export const INDEX_SHAPE = `{
  "session": { "summary": string, "topics": [ string ] },
  "items": [ { "messageId": string, "summary": string,
      "facts": [ { "content": string, "kind": "topic"|"fact"|"decision"|"conclusion", "rationale": string } ] } ]
}`

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function text(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.replace(/\s+/g, " ").trim()
  if (trimmed === "") return undefined
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed
}

function kind(value: unknown): TopicKind {
  return value === "topic" || value === "decision" || value === "conclusion" ? value : "fact"
}

export function validateIndexAnalysis(value: unknown): IndexAnalysis | null {
  if (!isRecord(value)) return null
  const session = isRecord(value.session) ? value.session : {}
  const summary = text(session.summary, 600) ?? ""
  const topics = Array.isArray(session.topics)
    ? session.topics.map((item) => text(item, 80)).filter((item): item is string => item !== undefined).slice(0, 8)
    : []

  const items: IndexItem[] = []
  if (Array.isArray(value.items)) {
    for (const raw of value.items.slice(0, 12)) {
      if (!isRecord(raw)) continue
      const messageId = text(raw.messageId, 80)
      const itemSummary = text(raw.summary, 300)
      if (!messageId || !itemSummary) continue
      const facts: IndexFact[] = []
      if (Array.isArray(raw.facts)) {
        for (const fact of raw.facts.slice(0, 4)) {
          if (!isRecord(fact)) continue
          const content = text(fact.content, 300)
          if (!content) continue
          const rationale = text(fact.rationale, 200)
          facts.push({ content, kind: kind(fact.kind), ...(rationale ? { rationale } : {}) })
        }
      }
      items.push({ messageId, summary: itemSummary, facts })
    }
  }

  if (summary === "" && items.length === 0) return null
  return { session: { summary, topics }, items }
}

export function parseIndexAnalysis(raw: string): IndexAnalysis | null {
  if (typeof raw !== "string" || raw.trim() === "") return null
  const cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim()
  const candidates = [cleaned]
  const start = cleaned.indexOf("{")
  const end = cleaned.lastIndexOf("}")
  if (start >= 0 && end > start) candidates.push(cleaned.slice(start, end + 1))
  for (const candidate of candidates) {
    try {
      return validateIndexAnalysis(JSON.parse(candidate))
    } catch {
      // Try the next candidate.
    }
  }
  return null
}
