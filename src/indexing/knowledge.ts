import type { MemoryDatabase } from "../db/database"
import type { SqlValue } from "../db/sqlite"
import type { Logger } from "../logging"
import { addForgottenTerm, listForgottenTerms, normalizeForgottenTerm, removeForgottenTerm } from "../memory/forget"
import { buildFtsQuery, likePattern } from "../memory/normalize"

export type TopicKind = "topic" | "fact" | "decision" | "conclusion"

export interface SessionRecord {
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

export interface TopicRecord {
  readonly id: number
  readonly sessionId: string | null
  readonly projectId: string
  readonly title: string
  readonly summary: string | null
  readonly kind: TopicKind
  readonly rationale: string | null
  readonly sourceMessageId: string | null
  readonly createdAt: number
}

export interface ChunkRecord {
  readonly id: number
  readonly sessionId: string
  readonly projectId: string
  readonly messageId: string
  readonly messageIndex: number
  readonly role: string
  readonly summary: string
  readonly preview: string | null
  readonly startOffset: number | null
  readonly endOffset: number | null
  readonly createdAt: number
}

export interface SessionHit extends SessionRecord {
  readonly score: number
}
export interface TopicHit extends TopicRecord {
  readonly score: number
}
export interface ChunkHit extends ChunkRecord {
  readonly score: number
}

export interface SessionUpsert {
  readonly sessionId: string
  readonly projectId: string
  readonly title: string | null
  readonly parentId?: string | null
  readonly forkOf?: string | null
  readonly agent?: string | null
  readonly model?: string | null
}

export interface SessionSummaryUpdate {
  readonly summary: string | null
  readonly topics: string | null
  readonly messageCount: number
  readonly indexedThrough: string | null
}

export interface ChunkInput {
  readonly summary: string
  readonly preview: string
  readonly start: number
  readonly end: number
}

export interface TopicInput {
  readonly title: string
  readonly summary?: string | null
  readonly kind: TopicKind
  readonly rationale?: string | null
  readonly sourceMessageId: string | null
}

interface SessionRow {
  session_id: string
  project_id: string
  title: string | null
  summary: string | null
  topics: string | null
  message_count: number
  chunk_count: number
  indexed_through: string | null
  created_at: number | null
  updated_at: number | null
  parent_id: string | null
  fork_of: string | null
}

interface TopicRow {
  id: number
  session_id: string | null
  project_id: string
  title: string
  summary: string | null
  kind: string
  rationale: string | null
  source_message_id: string | null
  created_at: number
}

interface ChunkRow {
  id: number
  session_id: string
  project_id: string
  message_id: string
  message_index: number
  role: string
  summary: string
  preview: string | null
  start_offset: number | null
  end_offset: number | null
  created_at: number
}

function mapSession(row: SessionRow): SessionRecord {
  return {
    sessionId: row.session_id,
    projectId: row.project_id,
    title: row.title,
    summary: row.summary,
    topics: row.topics,
    messageCount: row.message_count,
    chunkCount: row.chunk_count,
    indexedThrough: row.indexed_through,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    parentId: row.parent_id,
    forkOf: row.fork_of,
  }
}

function mapTopic(row: TopicRow): TopicRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    projectId: row.project_id,
    title: row.title,
    summary: row.summary,
    kind: (row.kind as TopicKind) ?? "topic",
    rationale: row.rationale,
    sourceMessageId: row.source_message_id,
    createdAt: row.created_at,
  }
}

function mapChunk(row: ChunkRow): ChunkRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    projectId: row.project_id,
    messageId: row.message_id,
    messageIndex: row.message_index,
    role: row.role,
    summary: row.summary,
    preview: row.preview,
    startOffset: row.start_offset,
    endOffset: row.end_offset,
    createdAt: row.created_at,
  }
}

/**
 * L1/L2/L3 index of past sessions.
 *
 * L1 = sessions (title, summary, topics), L2 = topics/facts/decisions,
 * L3 = message fragments. Original messages stay in OpenCode and are fetched on demand.
 */
export class KnowledgeStore {
  constructor(
    private readonly db: MemoryDatabase,
    private readonly log: Logger,
    private readonly now: () => number = () => Date.now(),
  ) {}

  upsertSession(input: SessionUpsert): void {
    const timestamp = this.now()
    this.db.run(
      `INSERT INTO sessions
         (session_id, project_id, title, parent_id, fork_of, agent, model, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET
         title = excluded.title,
         parent_id = COALESCE(excluded.parent_id, sessions.parent_id),
         fork_of = COALESCE(excluded.fork_of, sessions.fork_of),
         agent = COALESCE(excluded.agent, sessions.agent),
         model = COALESCE(excluded.model, sessions.model),
         updated_at = excluded.updated_at`,
      input.sessionId,
      input.projectId,
      input.title,
      input.parentId ?? null,
      input.forkOf ?? null,
      input.agent ?? null,
      input.model ?? null,
      timestamp,
      timestamp,
    )
  }

  setSessionSummary(sessionId: string, update: SessionSummaryUpdate): void {
    this.db.run(
      `UPDATE sessions
          SET summary = ?, topics = ?, message_count = ?, indexed_through = ?, updated_at = ?
        WHERE session_id = ?`,
      update.summary,
      update.topics,
      update.messageCount,
      update.indexedThrough,
      this.now(),
      sessionId,
    )
  }

  forgottenTerms(): string[] {
    return listForgottenTerms(this.db).map((entry) => entry.term)
  }

  rememberForgottenTerm(term: string): string | null {
    return addForgottenTerm(this.db, term, this.now())
  }

  forgetTerm(term: string): boolean {
    return removeForgottenTerm(this.db, term)
  }

  /** Removes every indexed fragment, topic and session text that mentions the term. */
  async forgetEverywhere(term: string): Promise<{ topics: number; chunks: number; sessions: number }> {
    const normalized = normalizeForgottenTerm(term)
    if (normalized === "") return { topics: 0, chunks: 0, sessions: 0 }
    const pattern = likePattern(normalized)
    const timestamp = this.now()
    return this.db.tx(() => {
      const count = (sql: string, ...params: SqlValue[]): number =>
        this.db.get<{ c: number }>(sql, ...params)?.c ?? 0
      const topics = count(
        "SELECT COUNT(*) AS c FROM topics WHERE lower(title) LIKE ? OR lower(IFNULL(summary,'')) LIKE ? OR lower(IFNULL(rationale,'')) LIKE ?",
        pattern,
        pattern,
        pattern,
      )
      const chunks = count(
        "SELECT COUNT(*) AS c FROM chunks WHERE lower(summary) LIKE ? OR lower(IFNULL(preview,'')) LIKE ?",
        pattern,
        pattern,
      )
      const sessions = count(
        "SELECT COUNT(*) AS c FROM sessions WHERE lower(IFNULL(summary,'')) LIKE ? OR lower(IFNULL(topics,'')) LIKE ? OR lower(IFNULL(title,'')) LIKE ?",
        pattern,
        pattern,
        pattern,
      )

      this.db.run(
        "DELETE FROM topics WHERE lower(title) LIKE ? OR lower(IFNULL(summary,'')) LIKE ? OR lower(IFNULL(rationale,'')) LIKE ?",
        pattern,
        pattern,
        pattern,
      )
      this.db.run(
        "DELETE FROM chunks WHERE lower(summary) LIKE ? OR lower(IFNULL(preview,'')) LIKE ?",
        pattern,
        pattern,
      )
      this.db.run(
        "UPDATE sessions SET summary = NULL, topics = NULL, updated_at = ? WHERE lower(IFNULL(summary,'')) LIKE ? OR lower(IFNULL(topics,'')) LIKE ? OR lower(IFNULL(title,'')) LIKE ?",
        timestamp,
        pattern,
        pattern,
        pattern,
      )
      this.log.info("knowledge purged for a forgotten term", { term: normalized, topics, chunks, sessions })
      return { topics, chunks, sessions }
    })
  }

  getSession(sessionId: string): SessionRecord | undefined {
    const row = this.db.get<SessionRow>("SELECT * FROM sessions WHERE session_id = ?", sessionId)
    return row ? mapSession(row) : undefined
  }

  listSessions(projectId: string, limit = 20): SessionRecord[] {
    return this.db
      .all<SessionRow>(
        "SELECT * FROM sessions WHERE project_id = ? ORDER BY COALESCE(updated_at, 0) DESC LIMIT ?",
        projectId,
        limit,
      )
      .map(mapSession)
  }

  searchSessions(query: string, projectId: string, limit = 3): SessionHit[] {
    const fts = buildFtsQuery(query)
    if (fts) {
      try {
        const rows = this.db.all<SessionRow & { score: number }>(
          `SELECT s.*, bm25(sessions_fts) AS score
             FROM sessions_fts
             JOIN sessions s ON s.rowid = sessions_fts.rowid
            WHERE sessions_fts MATCH ? AND s.project_id = ?
            ORDER BY score ASC, COALESCE(s.updated_at, 0) DESC
            LIMIT ?`,
          fts,
          projectId,
          limit,
        )
        if (rows.length > 0) return rows.map((row) => ({ ...mapSession(row), score: row.score }))
      } catch (error) {
        this.log.warn("session FTS query failed, falling back to LIKE", { error: String(error) })
      }
    }
    const pattern = likePattern(query.toLowerCase())
    return this.db
      .all<SessionRow & { score: number }>(
        `SELECT s.*, 0 AS score FROM sessions s
          WHERE s.project_id = ?
            AND (lower(s.title) LIKE ? ESCAPE '\\' OR lower(s.summary) LIKE ? ESCAPE '\\' OR lower(s.topics) LIKE ? ESCAPE '\\')
          ORDER BY COALESCE(s.updated_at, 0) DESC LIMIT ?`,
        projectId,
        pattern,
        pattern,
        pattern,
        limit,
      )
      .map((row) => ({ ...mapSession(row), score: row.score }))
  }

  searchTopics(query: string, projectId: string, limit = 6): TopicHit[] {
    const fts = buildFtsQuery(query)
    if (fts) {
      try {
        const rows = this.db.all<TopicRow & { score: number }>(
          `SELECT t.*, bm25(topics_fts) AS score
             FROM topics_fts
             JOIN topics t ON t.id = topics_fts.rowid
            WHERE topics_fts MATCH ? AND t.project_id = ?
            ORDER BY score ASC, t.created_at DESC
            LIMIT ?`,
          fts,
          projectId,
          limit,
        )
        if (rows.length > 0) return rows.map((row) => ({ ...mapTopic(row), score: row.score }))
      } catch (error) {
        this.log.warn("topic FTS query failed, falling back to LIKE", { error: String(error) })
      }
    }
    const pattern = likePattern(query.toLowerCase())
    return this.db
      .all<TopicRow & { score: number }>(
        `SELECT t.*, 0 AS score FROM topics t
          WHERE t.project_id = ?
            AND (lower(t.title) LIKE ? ESCAPE '\\' OR lower(t.summary) LIKE ? ESCAPE '\\' OR lower(t.rationale) LIKE ? ESCAPE '\\')
          ORDER BY t.created_at DESC LIMIT ?`,
        projectId,
        pattern,
        pattern,
        pattern,
        limit,
      )
      .map((row) => ({ ...mapTopic(row), score: row.score }))
  }

  searchChunks(query: string, projectId: string, limit = 6): ChunkHit[] {
    const fts = buildFtsQuery(query)
    if (fts) {
      try {
        const rows = this.db.all<ChunkRow & { score: number }>(
          `SELECT c.*, bm25(chunks_fts) AS score
             FROM chunks_fts
             JOIN chunks c ON c.id = chunks_fts.rowid
            WHERE chunks_fts MATCH ? AND c.project_id = ?
            ORDER BY score ASC, c.created_at DESC
            LIMIT ?`,
          fts,
          projectId,
          limit,
        )
        if (rows.length > 0) return rows.map((row) => ({ ...mapChunk(row), score: row.score }))
      } catch (error) {
        this.log.warn("chunk FTS query failed, falling back to LIKE", { error: String(error) })
      }
    }
    const pattern = likePattern(query.toLowerCase())
    return this.db
      .all<ChunkRow & { score: number }>(
        `SELECT c.*, 0 AS score FROM chunks c
          WHERE c.project_id = ?
            AND (lower(c.summary) LIKE ? ESCAPE '\\' OR lower(c.preview) LIKE ? ESCAPE '\\')
          ORDER BY c.created_at DESC LIMIT ?`,
        projectId,
        pattern,
        pattern,
        limit,
      )
      .map((row) => ({ ...mapChunk(row), score: row.score }))
  }

  /** Replaces every L2/L3 record produced for one message. */
  async replaceMessageKnowledge(
    sessionId: string,
    projectId: string,
    messageId: string,
    messageIndex: number,
    role: string,
    chunks: readonly ChunkInput[],
    topics: readonly TopicInput[],
  ): Promise<void> {
    const timestamp = this.now()
    await this.db.tx(() => {
      this.db.run("DELETE FROM chunks WHERE session_id = ? AND message_id = ?", sessionId, messageId)
      this.db.run("DELETE FROM topics WHERE session_id = ? AND source_message_id = ?", sessionId, messageId)
      for (const chunk of chunks) {
        this.db.run(
          `INSERT INTO chunks
             (session_id, project_id, message_id, message_index, role, summary, preview, start_offset, end_offset, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          sessionId,
          projectId,
          messageId,
          messageIndex,
          role,
          chunk.summary,
          chunk.preview,
          chunk.start,
          chunk.end,
          timestamp,
        )
      }
      for (const topic of topics) {
        this.db.run(
          `INSERT INTO topics
             (session_id, project_id, title, summary, kind, rationale, source_message_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          sessionId,
          projectId,
          topic.title,
          topic.summary ?? null,
          topic.kind,
          topic.rationale ?? null,
          topic.sourceMessageId,
          timestamp,
        )
      }
      this.db.run(
        "UPDATE sessions SET chunk_count = (SELECT COUNT(*) FROM chunks WHERE session_id = ?), updated_at = ? WHERE session_id = ?",
        sessionId,
        timestamp,
        sessionId,
      )
    })
  }

  markIndexed(messageId: string, sessionId: string, hash: string): void {
    this.db.run(
      `INSERT INTO indexed_messages (message_id, session_id, hash, indexed_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(message_id) DO UPDATE SET hash = excluded.hash, indexed_at = excluded.indexed_at`,
      messageId,
      sessionId,
      hash,
      this.now(),
    )
  }

  indexedHash(messageId: string): string | undefined {
    const row = this.db.get<{ hash: string }>("SELECT hash FROM indexed_messages WHERE message_id = ?", messageId)
    return row?.hash
  }

  async deleteSessionKnowledge(sessionId: string): Promise<void> {
    await this.db.tx(() => {
      this.db.run("DELETE FROM chunks WHERE session_id = ?", sessionId)
      this.db.run("DELETE FROM topics WHERE session_id = ?", sessionId)
      this.db.run("DELETE FROM sessions WHERE session_id = ?", sessionId)
      this.db.run("DELETE FROM indexed_messages WHERE session_id = ?", sessionId)
    })
  }

  stats(projectId: string): { sessions: number; topics: number; chunks: number; indexedMessages: number } {
    const one = (sql: string, ...params: SqlValue[]): number => this.db.get<{ c: number }>(sql, ...params)?.c ?? 0
    return {
      sessions: one("SELECT COUNT(*) AS c FROM sessions WHERE project_id = ?", projectId),
      topics: one("SELECT COUNT(*) AS c FROM topics WHERE project_id = ?", projectId),
      chunks: one("SELECT COUNT(*) AS c FROM chunks WHERE project_id = ?", projectId),
      indexedMessages: one(
        "SELECT COUNT(*) AS c FROM indexed_messages WHERE session_id IN (SELECT session_id FROM sessions WHERE project_id = ?)",
        projectId,
      ),
    }
  }
}
