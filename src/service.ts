import type { Analysis, AnalyzerQuery } from "./analyzer/schema"
import type { AnalyzerChain, ChainResult } from "./analyzer/chain"
import { buildPrompts } from "./analyzer/prompt"
import type { MemoryConfig } from "./config"
import { buildMemoryBlock } from "./context/builder"
import { redactText, type Logger } from "./logging"
import type { WriteQueue } from "./queue/writer"
import type { MemoryStore } from "./memory/store"
import type { SearchHit } from "./memory/types"

export interface MemoryServiceDeps {
  readonly store: MemoryStore
  readonly chain: AnalyzerChain
  readonly queue: WriteQueue
  readonly config: MemoryConfig
  readonly log: Logger
  readonly projectId: string | null
  readonly now?: () => number
}

export interface InjectionInput {
  readonly sessionID: string
  readonly messages: readonly unknown[]
}

export interface ServiceDiagnostics {
  readonly analyzer: ReturnType<AnalyzerChain["status"]>
  readonly queued: number
  readonly lastAnalysisAt: number | null
  readonly lastAnalysisError: string | null
}

const ANALYSIS_TTL_MS = 5 * 60_000

function textOf(message: unknown): string {
  if (!message || typeof message !== "object") return ""
  const record = message as { role?: string; content?: unknown }
  if (typeof record.content === "string") return record.content
  if (!Array.isArray(record.content)) return ""
  return record.content
    .map((part) => {
      if (!part || typeof part !== "object") return ""
      const value = part as { type?: string; text?: unknown }
      return value.type === "text" && typeof value.text === "string" ? value.text : ""
    })
    .filter((value) => value !== "")
    .join(" ")
    .trim()
}

function lastUserMessage(messages: readonly unknown[]): { id?: string; text: string } | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (!message || typeof message !== "object") continue
    if ((message as { role?: string }).role !== "user") continue
    return { id: (message as { id?: string }).id, text: textOf(message) }
  }
  return undefined
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | null> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (value: T | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => finish(null), timeoutMs)
    ;(timer as { unref?: () => void }).unref?.()
    promise.then(
      (value) => finish(value),
      () => finish(null),
    )
  })
}

/**
 * Coordinates the analyzer, retrieval, context building and the write queue.
 *
 * Retrieval is awaited before the model call so memory is available for the answer.
 * Writes are only queued; they never delay the turn.
 */
export class MemoryService {
  private readonly analyses = new Map<string, { promise: Promise<ChainResult | null>; startedAt: number }>()
  private readonly injected = new Map<string, string>()
  private readonly now: () => number
  private lastAnalysisAt: number | null = null
  private lastAnalysisError: string | null = null

  constructor(private readonly deps: MemoryServiceDeps) {
    this.now = deps.now ?? (() => Date.now())
  }

  /** Starts the analyzer for a new user message without blocking admission. */
  startAnalysis(sessionID: string, messageID: string, text: string): void {
    const key = `${sessionID}:${messageID}`
    if (this.analyses.has(key)) return
    if (this.skip(text)) return
    const promise = this.runAnalysis(text, sessionID, messageID)
    this.analyses.set(key, { promise, startedAt: this.now() })
    this.prune()
    void promise.finally(() => undefined)
  }

  /**
   * Returns the memory block for the current turn, or `null`.
   * Uses the analyzer's queries when available and falls back to a local keyword
   * search when the analyzer is unavailable.
   */
  async buildInjection(input: InjectionInput): Promise<string | null> {
    const { sessionID, messages } = input
    const { config, store, log, projectId } = this.deps
    if (config.privacy.excludedSessions.includes(sessionID)) return null

    const user = lastUserMessage(messages)
    if (!user || user.text.trim() === "") return null
    if (user.id && this.injected.get(sessionID) === user.id) return null
    if (this.skip(user.text)) return null

    let analysis: ChainResult | null = null
    const key = user.id ? `${sessionID}:${user.id}` : undefined
    const pending = key ? this.analyses.get(key) : undefined

    if (pending) {
      analysis = await withTimeout(pending.promise, config.analyzer.timeoutMs)
      if (key) this.analyses.delete(key)
    } else if (user.id) {
      analysis = await withTimeout(this.runAnalysis(user.text, sessionID, user.id), config.analyzer.timeoutMs)
    }

    if (analysis) {
      this.applyWrites(analysis.analysis, sessionID, user.id)
    } else {
      this.lastAnalysisError = "analyzer unavailable"
      log.debug("analyzer unavailable; using local keyword recall", { sessionID })
    }

    const queries: readonly AnalyzerQuery[] = analysis?.analysis.retrieve.needed
      ? analysis.analysis.retrieve.queries
      : []

    let hits: SearchHit[]
    if (analysis) {
      hits = queries.length > 0 ? this.searchQueries(queries) : []
    } else {
      hits = store.search(user.text, {
        projectId,
        limit: config.context.maxResults,
      })
    }

    hits = hits.filter((hit) => (hit.scope === "global" ? config.scopes.global : config.scopes.project))

    if (user.id) this.injected.set(sessionID, user.id)
    if (this.injected.size > 500) {
      const oldest = this.injected.keys().next()
      if (!oldest.done) this.injected.delete(oldest.value)
    }

    const block = buildMemoryBlock(hits, config.context.budgetTokens)
    if (block && hits.length > 0) {
      void store.touch(hits.map((hit) => hit.id)).catch(() => undefined)
      log.debug("injected memory", { sessionID, count: hits.length, source: analysis ? "analyzer" : "fallback" })
    }
    return block
  }

  diagnostics(): ServiceDiagnostics {
    return {
      analyzer: this.deps.chain.status(),
      queued: this.deps.queue.pending(),
      lastAnalysisAt: this.lastAnalysisAt,
      lastAnalysisError: this.lastAnalysisError,
    }
  }

  private async runAnalysis(text: string, sessionID: string, messageID: string): Promise<ChainResult | null> {
    const { config, chain, store, log, projectId } = this.deps
    try {
      const message = config.privacy.redact ? redactText(text) : text
      const prompts = buildPrompts({
        message,
        projectId,
        existingKeys: store.keys(projectId),
        maxChars: config.analyzer.maxInputChars,
      })
      const result = await chain.analyze(prompts)
      this.lastAnalysisAt = this.now()
      this.lastAnalysisError = result ? null : "all analyzer links failed"
      if (result) {
        log.debug("analysis complete", {
          sessionID,
          messageID,
          link: result.label,
          facts: result.analysis.write.facts.length,
          queries: result.analysis.retrieve.queries.length,
        })
      }
      return result
    } catch (error) {
      this.lastAnalysisError = error instanceof Error ? error.message : String(error)
      log.warn("analyzer failed", { error: this.lastAnalysisError })
      return null
    }
  }

  private applyWrites(analysis: Analysis, sessionID: string, messageID: string | undefined): void {
    const { config, queue, projectId, log } = this.deps
    if (!config.quality.autoSave) return

    for (const fact of analysis.write.facts) {
      if (fact.scope === "project" && !projectId) {
        log.debug("skipping project fact without a project id", { content: fact.content.slice(0, 80) })
        continue
      }
      if (fact.scope === "global" && !config.scopes.global) continue
      if (fact.scope === "project" && !config.scopes.project) continue
      if (config.privacy.excludedCategories.includes(fact.category)) continue

      if (fact.action === "delete") {
        if (!fact.key) continue
        void queue
          .enqueue({
            kind: "delete",
            scope: fact.scope,
            projectId: fact.scope === "project" ? projectId : null,
            key: fact.key,
          })
          .catch((error) => log.warn("failed to enqueue a memory delete", { error: String(error) }))
        continue
      }

      if (fact.importance < config.quality.minImportance) {
        log.debug("skipping a low-importance fact", { content: fact.content.slice(0, 80) })
        continue
      }

      void queue
        .enqueue({
          kind: "fact",
          input: {
            scope: fact.scope,
            projectId: fact.scope === "project" ? projectId : null,
            category: fact.category,
            content: fact.content,
            importance: fact.importance,
            confidence: fact.confidence,
            source: { type: "conversation", sessionId: sessionID, messageId: messageID ?? null },
            ...(fact.key ? { key: fact.key } : {}),
            ...(fact.action === "update" ? { action: "update" as const, supersedes: fact.key ?? null } : {}),
          },
        })
        .catch((error) => log.warn("failed to enqueue a memory write", { error: String(error) }))
    }
  }

  private searchQueries(queries: readonly AnalyzerQuery[]): SearchHit[] {
    const { store, config, projectId } = this.deps
    const seen = new Set<number>()
    const hits: SearchHit[] = []
    for (const query of queries) {
      const found = store.search(query.query, {
        scope: query.scope,
        projectId,
        limit: config.context.maxResults,
      })
      for (const hit of found) {
        if (seen.has(hit.id)) continue
        seen.add(hit.id)
        hits.push(hit)
        if (hits.length >= config.context.maxResults) return hits
      }
    }
    return hits
  }

  private skip(text: string): boolean {
    const trimmed = text.trim()
    return trimmed === "" || trimmed.startsWith("/memory")
  }

  private prune(): void {
    const cutoff = this.now() - ANALYSIS_TTL_MS
    for (const [key, entry] of this.analyses) {
      if (entry.startedAt < cutoff) this.analyses.delete(key)
    }
  }
}
