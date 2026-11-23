import { createHash } from "node:crypto"
import type { AnalyzerChain } from "../analyzer/chain"
import type { MemoryConfig } from "../config"
import type { Logger } from "../logging"
import { matchesForgotten } from "../memory/forget"
import { fallbackSummary, previewOf, splitText } from "./chunker"
import type { ChunkInput, KnowledgeStore, TopicInput } from "./knowledge"
import { buildIndexPrompts } from "./prompt"
import { parseIndexAnalysis, type IndexAnalysis } from "./schema"

export interface IndexedMessage {
  readonly id: string
  readonly role: string
  readonly text: string
}

export interface SessionSnapshot {
  readonly sessionId: string
  readonly projectId: string
  readonly title: string | null
  readonly parentId: string | null
  readonly forkOf: string | null
  readonly agent: string | null
  readonly model: string | null
  readonly messages: readonly IndexedMessage[]
}

export interface IndexStats {
  readonly sessionId: string
  readonly indexed: number
  readonly skipped: number
  readonly remaining: number
  readonly chunks: number
  readonly topics: number
  readonly batches: number
  readonly failed: number
}

export interface IndexerDeps {
  readonly knowledge: KnowledgeStore
  readonly chain: AnalyzerChain
  readonly config: MemoryConfig
  readonly log: Logger
  readonly readSession: (sessionId: string) => Promise<SessionSnapshot | null>
  readonly now?: () => number
}

function hashMessage(role: string, text: string): string {
  return createHash("sha256").update(`${role}\n${text}`).digest("hex")
}

function chunksOf(text: string, summary: string, chunkChars: number): ChunkInput[] {
  return splitText(text, chunkChars).map((segment) => ({
    summary,
    preview: previewOf(segment.text),
    start: segment.start,
    end: segment.end,
  }))
}

function topicsOf(analysis: IndexAnalysis | null, messageId: string): TopicInput[] {
  const item = analysis?.items.find((entry) => entry.messageId === messageId)
  if (!item) return []
  return item.facts.map((fact) => ({
    title: fact.content,
    summary: null,
    kind: fact.kind,
    rationale: fact.rationale ?? null,
    sourceMessageId: messageId,
  }))
}

/**
 * Incremental indexer for past sessions.
 *
 * Runs after a session goes idle, processes only new or changed messages, and never
 * blocks the conversation. Analyzer failures degrade to local summaries so the index
 * still grows and does not retry forever.
 */
export class Indexer {
  private readonly inFlight = new Set<string>()
  private readonly now: () => number

  constructor(private readonly deps: IndexerDeps) {
    this.now = deps.now ?? (() => Date.now())
  }

  isIndexing(sessionId: string): boolean {
    return this.inFlight.has(sessionId)
  }

  async indexSession(sessionId: string, options: { force?: boolean } = {}): Promise<IndexStats> {
    const { knowledge, config, log } = this.deps
    const empty: IndexStats = {
      sessionId,
      indexed: 0,
      skipped: 0,
      remaining: 0,
      chunks: 0,
      topics: 0,
      batches: 0,
      failed: 0,
    }

    if (!config.indexing.enabled && !options.force) return empty
    if (this.inFlight.has(sessionId)) return empty
    this.inFlight.add(sessionId)

    try {
      const snapshot = await this.deps.readSession(sessionId)
      if (!snapshot) return empty

      const messages = snapshot.messages
        .filter((message) => message.text.trim() !== "")
        .slice(-config.indexing.maxMessagesPerSession)

      if (messages.length < config.indexing.minMessages) return empty

      knowledge.upsertSession({
        sessionId,
        projectId: snapshot.projectId,
        title: snapshot.title,
        parentId: snapshot.parentId,
        forkOf: snapshot.forkOf,
        agent: snapshot.agent,
        model: snapshot.model,
      })

      const pending = messages.filter((message) => {
        if (options.force) return true
        return knowledge.indexedHash(message.id) !== hashMessage(message.role, message.text)
      })

      if (pending.length === 0) {
        const existing = knowledge.getSession(sessionId)
        if (existing && existing.messageCount !== messages.length) {
          knowledge.setSessionSummary(sessionId, {
            summary: existing.summary,
            topics: existing.topics,
            messageCount: messages.length,
            indexedThrough: messages[messages.length - 1]?.id ?? existing.indexedThrough,
          })
        }
        return { ...empty, skipped: messages.length }
      }

      const limit = config.indexing.batchSize * config.indexing.maxBatchesPerRun
      const selected = pending.slice(0, limit)
      let indexed = 0
      let chunks = 0
      let topics = 0
      let batches = 0
      let failed = 0
      let sessionSummary: string | null = null
      const sessionTopics = new Set<string>()
      const forgotten = knowledge.forgottenTerms()

      for (let offset = 0; offset < selected.length; offset += config.indexing.batchSize) {
        const batch = selected.slice(offset, offset + config.indexing.batchSize)
        batches++

        let analysis: IndexAnalysis | null = null
        try {
          const prompts = buildIndexPrompts({
            title: snapshot.title,
            projectId: snapshot.projectId,
            messages: batch.map((message) => ({ id: message.id, role: message.role, text: message.text })),
            maxCharsPerMessage: config.indexing.maxCharsPerMessage,
          })
          const result = await this.deps.chain.run(prompts, parseIndexAnalysis)
          analysis = result?.value ?? null
        } catch (error) {
          log.warn("session indexing batch failed", { sessionId, error: String(error) })
        }

        if (!analysis) {
          failed++
          log.debug("indexing with local summaries only", { sessionId, batch: batch.length })
        } else {
          if (analysis.session.summary && !matchesForgotten(analysis.session.summary, forgotten)) {
            sessionSummary = analysis.session.summary
          }
          for (const topic of analysis.session.topics) {
            if (!matchesForgotten(topic, forgotten)) sessionTopics.add(topic)
          }
        }

        for (const [index, message] of batch.entries()) {
          if (matchesForgotten(message.text, forgotten)) {
            // The user asked to forget this term: keep the message out of the index entirely.
            await knowledge.replaceMessageKnowledge(
              sessionId,
              snapshot.projectId,
              message.id,
              index,
              message.role,
              [],
              [],
            )
            knowledge.markIndexed(message.id, sessionId, hashMessage(message.role, message.text))
            indexed++
            continue
          }
          const item = analysis?.items.find((entry) => entry.messageId === message.id)
          const candidateSummary = item?.summary ?? fallbackSummary(message.text)
          const summary = matchesForgotten(candidateSummary, forgotten) ? fallbackSummary(message.text) : candidateSummary
          const messageChunks = chunksOf(message.text, summary, config.indexing.chunkChars).filter(
            (chunk) => !matchesForgotten(`${chunk.summary} ${chunk.preview ?? ""}`, forgotten),
          )
          const messageTopics = topicsOf(analysis, message.id).filter(
            (topic) => !matchesForgotten(`${topic.title} ${topic.summary ?? ""} ${topic.rationale ?? ""}`, forgotten),
          )

          await knowledge.replaceMessageKnowledge(
            sessionId,
            snapshot.projectId,
            message.id,
            index,
            message.role,
            messageChunks,
            messageTopics,
          )
          knowledge.markIndexed(message.id, sessionId, hashMessage(message.role, message.text))
          indexed++
          chunks += messageChunks.length
          topics += messageTopics.length
        }
      }

      const existing = knowledge.getSession(sessionId)
      const lastMessage = messages[messages.length - 1]
      const candidateSessionSummary =
        sessionSummary ?? existing?.summary ?? fallbackSummary(messages.map((message) => message.text).join(" "), 600)
      const existingTopics = existing?.topics ?? null
      knowledge.setSessionSummary(sessionId, {
        summary: matchesForgotten(candidateSessionSummary, forgotten) ? null : candidateSessionSummary,
        topics:
          sessionTopics.size > 0
            ? [...sessionTopics].join(", ")
            : existingTopics && !matchesForgotten(existingTopics, forgotten)
              ? existingTopics
              : null,
        messageCount: messages.length,
        indexedThrough: lastMessage?.id ?? existing?.indexedThrough ?? null,
      })

      log.info("session indexed", { sessionId, indexed, chunks, topics, batches, failed })
      return {
        sessionId,
        indexed,
        skipped: messages.length - pending.length,
        remaining: pending.length - selected.length,
        chunks,
        topics,
        batches,
        failed,
      }
    } catch (error) {
      log.warn("session indexing failed", { sessionId, error: String(error) })
      return empty
    } finally {
      this.inFlight.delete(sessionId)
    }
  }
}
