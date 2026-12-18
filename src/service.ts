import type { Analysis, AnalyzerQuery } from "./analyzer/schema"
import type { AnalyzerChain, ChainResult } from "./analyzer/chain"
import { buildAnswerPrompts, buildPrompts } from "./analyzer/prompt"
import type { MemoryConfig } from "./config"
import { buildContextBlock, type OriginalExcerpt } from "./context/builder"
import type { ChunkHit, KnowledgeStore, SessionHit, TopicHit } from "./indexing/knowledge"
import { redactText, type Logger } from "./logging"
import { lastUserMessage } from "./messages"
import type { WriteQueue } from "./queue/writer"
import type { MemoryStore } from "./memory/store"
import { matchesForgotten } from "./memory/forget"
import type { MemorySourceType, SearchHit } from "./memory/types"

export interface MemoryServiceDeps {
  readonly store: MemoryStore
  readonly chain: AnalyzerChain
  readonly queue: WriteQueue
  readonly knowledge: KnowledgeStore
  readonly config: MemoryConfig
  readonly log: Logger
  readonly projectId: string | null
  /** Reads the original message text from OpenCode storage. */
  readonly readOriginal?: (sessionId: string, messageId: string) => Promise<string | null>
  readonly now?: () => number
}

export interface InjectionInput {
  readonly sessionID: string
  readonly messages: readonly unknown[]
}

export interface AssistantReplyInput {
  readonly sessionID: string
  readonly assistantMessageID: string
  readonly question: string
  readonly answer: string
}

export interface ServiceDiagnostics {
  readonly analyzer: ReturnType<AnalyzerChain["status"]>
  readonly queued: number
  readonly lastAnalysisAt: number | null
  readonly lastAnalysisError: string | null
}

const ANALYSIS_TTL_MS = 5 * 60_000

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
  private readonly assistantInFlight = new Set<string>()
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
    if (this.deps.store.wasAnalyzed(messageID)) return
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

    const alreadyAnalyzed = user.id ? store.wasAnalyzed(user.id) : false
    let analysis: ChainResult | null = null

    if (alreadyAnalyzed) {
      log.debug("prompt was analyzed before; using local recall", { sessionID, messageID: user.id })
    } else {
      const key = user.id ? `${sessionID}:${user.id}` : undefined
      const pending = key ? this.analyses.get(key) : undefined

      if (pending) {
        analysis = await withTimeout(pending.promise, config.analyzer.timeoutMs)
        if (key) this.analyses.delete(key)
      } else if (user.id) {
        analysis = await withTimeout(this.runAnalysis(user.text, sessionID, user.id), config.analyzer.timeoutMs)
      }

      if (analysis) {
        this.applyWrites(analysis.value, sessionID, user.id)
        if (user.id) {
          await store
            .markAnalyzed(user.id)
            .catch((error) => log.warn("failed to record an analyzed prompt", { error: String(error) }))
        }
      }
    }

    if (!analysis && !alreadyAnalyzed) {
      this.lastAnalysisError = "analyzer unavailable"
      log.debug("analyzer unavailable; using local keyword recall", { sessionID })
    }

    const queries: readonly AnalyzerQuery[] = analysis?.value.retrieve.needed
      ? analysis.value.retrieve.queries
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

    const knowledge = analysis && queries.length > 0 && projectId ? this.searchKnowledge(queries) : { topics: [], sessions: [], chunks: [] }
    const originals = await this.fetchOriginals(knowledge.chunks)

    const block = buildContextBlock({
      memories: hits,
      topics: knowledge.topics,
      sessions: knowledge.sessions,
      chunks: knowledge.chunks,
      originals,
      budgetTokens: config.context.budgetTokens,
      shares: config.context.shares,
    })
    if (block && hits.length > 0) {
      void store.touch(hits.map((hit) => hit.id)).catch(() => undefined)
      log.info("injected memory", {
        sessionID,
        memories: hits.length,
        topics: knowledge.topics.length,
        sessions: knowledge.sessions.length,
        chunks: knowledge.chunks.length,
        originals: originals.length,
        chars: block.length,
        source: analysis ? "analyzer" : "fallback",
      })
    }
    return block
  }

  private searchKnowledge(queries: readonly AnalyzerQuery[]): {
    topics: TopicHit[]
    sessions: SessionHit[]
    chunks: ChunkHit[]
  } {
    const { knowledge, projectId } = this.deps
    const topics = new Map<number, TopicHit>()
    const sessions = new Map<string, SessionHit>()
    const chunks = new Map<number, ChunkHit>()
    if (!projectId) return { topics: [], sessions: [], chunks: [] }

    for (const query of queries) {
      for (const topic of knowledge.searchTopics(query.query, projectId, 4)) topics.set(topic.id, topic)
      for (const session of knowledge.searchSessions(query.query, projectId, 2)) sessions.set(session.sessionId, session)
      for (const chunk of knowledge.searchChunks(query.query, projectId, 4)) chunks.set(chunk.id, chunk)
    }

    return {
      topics: [...topics.values()].slice(0, 6),
      sessions: [...sessions.values()].slice(0, 3),
      chunks: [...chunks.values()].slice(0, 5),
    }
  }

  /**
   * Fetches original fragments for the best chunks when their preview is only a
   * shortened version. This is the "original sessions" level of the hierarchy.
   */
  private async fetchOriginals(chunks: readonly ChunkHit[]): Promise<OriginalExcerpt[]> {
    const { config, readOriginal, log } = this.deps
    if (!config.indexing.fetchOriginals || !readOriginal) return []
    const picked = [...chunks].sort((a, b) => a.score - b.score).slice(0, 2)
    const seen = new Set<string>()
    const result: OriginalExcerpt[] = []

    for (const chunk of picked) {
      if (seen.has(chunk.messageId)) continue
      seen.add(chunk.messageId)
      try {
        const original = await readOriginal(chunk.sessionId, chunk.messageId)
        if (!original) continue
        const start = chunk.startOffset ?? 0
        const end = chunk.endOffset ?? Math.min(original.length, start + config.indexing.originalChars)
        const slice = original.slice(start, Math.max(end, start + 1)).trim()
        if (slice === "") continue
        const text = slice.length > config.indexing.originalChars
          ? `${slice.slice(0, config.indexing.originalChars - 1)}…`
          : slice
        result.push({ sessionId: chunk.sessionId, messageId: chunk.messageId, text })
      } catch (error) {
        log.debug("failed to read an original fragment", { error: String(error) })
      }
    }

    return result
  }

  /**
   * Analyzes the assistant's final answer and writes durable facts.
   * Only the final answer is passed in; tool calls and intermediate steps never reach here.
   */
  async analyzeAssistantReply(input: AssistantReplyInput): Promise<void> {
    const { config, chain, store, log, projectId } = this.deps
    const { sessionID, assistantMessageID } = input
    if (config.privacy.excludedSessions.includes(sessionID)) return
    if (!config.quality.autoSave) return
    if (this.assistantInFlight.has(assistantMessageID)) return
    const rawAnswer = config.privacy.redact ? redactText(input.answer) : input.answer
    const answer = rawAnswer.trim()
    if (answer === "") return
    if (store.wasAnalyzed(assistantMessageID)) return

    this.assistantInFlight.add(assistantMessageID)
    try {
      const question = (config.privacy.redact ? redactText(input.question) : input.question).trim()
      const seen = new Map<number, SearchHit>()
      for (const query of [question, answer.slice(0, 1500)]) {
        if (query.trim() === "") continue
        for (const hit of store.search(query, { projectId, limit: 5 })) {
          if (!seen.has(hit.id)) seen.set(hit.id, hit)
        }
      }
      const existingMemories = [...seen.values()]
        .filter((record): record is SearchHit & { key: string } => record.key !== null)
        .slice(0, 30)
        .map((record) => ({ key: record.key, content: record.content.slice(0, 180) }))
      const prompts = buildAnswerPrompts({
        question,
        answer,
        projectId,
        existingKeys: store.keys(projectId),
        existingMemories,
        maxChars: config.analyzer.maxInputChars,
      })
      const result = await chain.analyze(prompts)
      if (!result) {
        this.lastAnalysisError = "all analyzer links failed"
        log.debug("assistant analysis unavailable", { sessionID, messageID: assistantMessageID })
        return
      }
      this.lastAnalysisAt = this.now()
      this.lastAnalysisError = null
      const facts = result.value.write.facts.filter((fact) => fact.action !== "delete")
      this.applyWrites(
        { write: { needed: result.value.write.needed, facts }, retrieve: { needed: false, queries: [] } },
        sessionID,
        assistantMessageID,
        "assistant",
      )
      await store
        .markAnalyzed(assistantMessageID)
        .catch((error) => log.warn("failed to record an analyzed answer", { error: String(error) }))
      if (facts.length > 0) {
        log.info("analysis", { sessionID, source: "assistant", link: result.label, facts: facts.length, queries: 0 })
      } else {
        log.debug("assistant analysis complete", { sessionID, messageID: assistantMessageID, link: result.label })
      }
    } catch (error) {
      this.lastAnalysisError = error instanceof Error ? error.message : String(error)
      log.warn("assistant analysis failed", { sessionID, error: this.lastAnalysisError })
    } finally {
      this.assistantInFlight.delete(assistantMessageID)
    }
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
      const existingMemories = store
        .search(message, { projectId, limit: 5 })
        .filter((record): record is typeof record & { key: string } => record.key !== null)
        .map((record) => ({ key: record.key, content: record.content.slice(0, 180) }))
      const prompts = buildPrompts({
        message,
        projectId,
        existingKeys: store.keys(projectId),
        existingMemories,
        maxChars: config.analyzer.maxInputChars,
      })
      const result = await chain.analyze(prompts)
      this.lastAnalysisAt = this.now()
      this.lastAnalysisError = result ? null : "all analyzer links failed"
      if (result) {
        const facts = result.value.write.facts.length
        const queries = result.value.retrieve.queries.length
        if (facts > 0 || queries > 0) {
          log.info("analysis", { sessionID, link: result.label, facts, queries })
        } else {
          log.debug("analysis complete", { sessionID, messageID, link: result.label, facts, queries })
        }
      }
      return result
    } catch (error) {
      this.lastAnalysisError = error instanceof Error ? error.message : String(error)
      log.warn("analyzer failed", { error: this.lastAnalysisError })
      return null
    }
  }

  private applyWrites(
    analysis: Analysis,
    sessionID: string,
    messageID: string | undefined,
    sourceType: MemorySourceType = "conversation",
  ): void {
    const { config, queue, projectId, log } = this.deps
    if (!config.quality.autoSave) return
    const forgotten = this.deps.knowledge.forgottenTerms()

    for (const fact of analysis.write.facts) {
      if (matchesForgotten(fact.content, forgotten)) {
        log.debug("skipping a fact with a forgotten term", { content: fact.content.slice(0, 80) })
        continue
      }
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
            source: { type: sourceType, sessionId: sessionID, messageId: messageID ?? null },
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
