import { estimateTokens } from "../memory/normalize"
import type { MemoryRecord, SearchHit } from "../memory/types"
import type { ChunkHit, SessionHit, TopicHit } from "../indexing/knowledge"

export function formatHit(hit: SearchHit | MemoryRecord): string {
  const scope = hit.scope === "global" ? "global" : "project"
  const source = hit.sourceSessionId
    ? ` [source: ${hit.sourceSessionId}${hit.sourceMessageId ? `/${hit.sourceMessageId}` : ""}]`
    : ""
  return `- (${scope}/${hit.category}) ${hit.content}${source}`
}

export interface OriginalExcerpt {
  readonly sessionId: string
  readonly messageId: string
  readonly text: string
}

export interface ContextInput {
  readonly memories?: readonly SearchHit[]
  readonly topics?: readonly TopicHit[]
  readonly sessions?: readonly SessionHit[]
  readonly chunks?: readonly ChunkHit[]
  readonly originals?: readonly OriginalExcerpt[]
  readonly budgetTokens: number
  /** Fraction of the budget each level may use, in cumulative order. */
  readonly shares?: {
    readonly memory: number
    readonly knowledge: number
    readonly originals: number
  }
}

function formatDate(value: number | null): string {
  if (!value) return "undated"
  return new Date(value).toISOString().slice(0, 10)
}

/**
 * Builds the compact block injected into the model request.
 *
 * Sections are added in priority order (curated memory first, then decisions,
 * sessions and excerpts) and stop as soon as the token budget is exhausted.
 */
export function buildContextBlock(input: ContextInput): string | null {
  const lines: string[] = []
  let used = 0
  const shares = input.shares ?? { memory: 1, knowledge: 0, originals: 0 }
  const total = input.budgetTokens
  const memoryCap = Math.max(1, Math.floor(total * shares.memory))
  const knowledgeCap = Math.max(memoryCap, Math.floor(total * (shares.memory + shares.knowledge)))
  const originalsCap = Math.max(knowledgeCap, Math.floor(total * (shares.memory + shares.knowledge + shares.originals)))

  const push = (line: string, cap: number): boolean => {
    const cost = estimateTokens(line) + 1
    if (used + cost > cap) return false
    lines.push(line)
    used += cost
    return true
  }

  const memories = input.memories ?? []
  const global = memories.filter((hit) => hit.scope === "global")
  const project = memories.filter((hit) => hit.scope === "project")

  if (shares.memory > 0 && global.length > 0) {
    if (push("Global memory (about the user, applies to every project):", memoryCap)) {
      for (const hit of global) if (!push(formatHit(hit), memoryCap)) break
    }
  }
  if (shares.memory > 0 && project.length > 0) {
    if (push("Project memory (this project only):", memoryCap)) {
      for (const hit of project) if (!push(formatHit(hit), memoryCap)) break
    }
  }

  const topics = input.topics ?? []
  if (shares.knowledge > 0 && topics.length > 0) {
    if (push("Decisions and facts from earlier sessions:", knowledgeCap)) {
      for (const topic of topics) {
        const reason = topic.rationale ? ` — ${topic.rationale}` : ""
        const source = topic.sessionId
          ? ` [source: ${topic.sessionId}${topic.sourceMessageId ? `/${topic.sourceMessageId}` : ""}]`
          : ""
        if (!push(`- (${topic.kind}) ${topic.title}${reason}${source}`, knowledgeCap)) break
      }
    }
  }

  const sessions = input.sessions ?? []
  if (shares.knowledge > 0 && sessions.length > 0) {
    if (push("Earlier sessions in this project:", knowledgeCap)) {
      for (const session of sessions) {
        const title = session.title ?? "untitled"
        const summary = session.summary ? `: ${session.summary}` : ""
        if (!push(`- [${formatDate(session.updatedAt ?? session.createdAt)}] ${title}${summary} [source: ${session.sessionId}]`, knowledgeCap)) break
      }
    }
  }

  const chunks = input.chunks ?? []
  if (shares.knowledge > 0 && chunks.length > 0) {
    if (push("Excerpts from earlier messages:", knowledgeCap)) {
      for (const chunk of chunks) {
        const preview = chunk.preview ?? chunk.summary
        if (!push(`- "${preview}" [source: ${chunk.sessionId}/${chunk.messageId}]`, knowledgeCap)) break
      }
    }
  }

  const originals = input.originals ?? []
  if (shares.originals > 0 && originals.length > 0) {
    if (push("Original fragments:", originalsCap)) {
      for (const original of originals) {
        if (!push(`- "${original.text}" [source: ${original.sessionId}/${original.messageId}]`, originalsCap)) break
      }
    }
  }

  if (lines.length === 0) return null
  return `<memory>\n${lines.join("\n")}\n</memory>`
}

/** Memories-only helper used by the memory tool. */
export function buildMemoryBlock(hits: readonly SearchHit[], budgetTokens: number): string | null {
  return buildContextBlock({ memories: hits, budgetTokens })
}
