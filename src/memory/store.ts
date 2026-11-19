import type { Category } from "../config"
import type { MemoryDatabase } from "../db/database"
import type { SqlValue } from "../db/sqlite"
import type { Logger } from "../logging"
import { buildFtsQuery, contentHash, likePattern, normalizeContent, normalizeKey } from "./normalize"
import type {
  AddMemoryInput,
  AddMemoryResult,
  MemoryFilter,
  MemoryHistoryEntry,
  MemoryRecord,
  MemoryStats,
  Scope,
  SearchHit,
} from "./types"

interface MemoryRow {
  id: number
  scope: string
  project_id: string | null
  category: string
  content: string
  key: string | null
  content_hash: string
  importance: number
  confidence: number
  status: string
  source_type: string
  source_session_id: string | null
  source_message_id: string | null
  created_at: number
  updated_at: number
  last_used_at: number | null
  use_count: number
}

interface HistoryRow {
  id: number
  memory_id: number
  action: string
  old_content: string | null
  new_content: string | null
  reason: string | null
  created_at: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function mapRow(row: MemoryRow): MemoryRecord {
  return {
    id: row.id,
    scope: row.scope === "project" ? "project" : "global",
    projectId: row.project_id,
    category: row.category as Category,
    content: row.content,
    key: row.key,
    contentHash: row.content_hash,
    importance: row.importance,
    confidence: row.confidence,
    status: row.status as MemoryRecord["status"],
    sourceType: row.source_type as MemoryRecord["sourceType"],
    sourceSessionId: row.source_session_id,
    sourceMessageId: row.source_message_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastUsedAt: row.last_used_at,
    useCount: row.use_count,
  }
}

function mapHistory(row: HistoryRow): MemoryHistoryEntry {
  return {
    id: row.id,
    memoryId: row.memory_id,
    action: row.action as MemoryHistoryEntry["action"],
    oldContent: row.old_content,
    newContent: row.new_content,
    reason: row.reason,
    createdAt: row.created_at,
  }
}

export interface UpdateMemoryPatch {
  readonly content?: string
  readonly category?: Category
  readonly importance?: number
  readonly confidence?: number
  readonly key?: string | null
}

export type UpdateMemoryResult =
  | { readonly ok: true; readonly record: MemoryRecord }
  | { readonly ok: false; readonly reason: "not_found" | "duplicate" | "empty" }

export class MemoryStore {
  constructor(
    private readonly db: MemoryDatabase,
    private readonly log: Logger,
    private readonly now: () => number = () => Date.now(),
  ) {}

  get(id: number): MemoryRecord | undefined {
    const row = this.db.get<MemoryRow>("SELECT * FROM memories WHERE id = ?", id)
    return row ? mapRow(row) : undefined
  }

  history(id: number): MemoryHistoryEntry[] {
    return this.db
      .all<HistoryRow>("SELECT * FROM memory_history WHERE memory_id = ? ORDER BY created_at ASC, id ASC", id)
      .map(mapHistory)
  }

  async add(input: AddMemoryInput): Promise<AddMemoryResult> {
    const content = input.content.trim()
    if (content === "") throw new Error("memory content must not be empty")
    const scope: Scope = input.scope
    const projectId = scope === "global" ? null : (input.projectId ?? null)
    if (scope === "project" && !projectId) throw new Error("project-scoped memory requires a project id")

    const hash = contentHash(content)
    const key = input.key ? normalizeKey(input.key) : null
    const importance = clamp(Math.round(input.importance ?? 3), 1, 5)
    const confidence = clamp(input.confidence ?? 0.8, 0, 1)
    const timestamp = this.now()

    return this.db.tx(() => {
      const existing = this.db.get<MemoryRow>(
        `SELECT * FROM memories
          WHERE scope = ? AND IFNULL(project_id,'') = ? AND content_hash = ?
            AND status IN ('active','conflicted')
          LIMIT 1`,
        scope,
        projectId ?? "",
        hash,
      )
      if (existing) {
        this.log.debug("memory already stored", { id: existing.id })
        return { outcome: "duplicate", record: mapRow(existing) } as const
      }

      let status: "active" | "conflicted" = "active"
      let outcome: AddMemoryResult["outcome"] = "created"

      if (key) {
        const sameKey = this.db.all<MemoryRow>(
          `SELECT * FROM memories
            WHERE scope = ? AND IFNULL(project_id,'') = ? AND key = ?
              AND status IN ('active','conflicted')
            ORDER BY updated_at DESC`,
          scope,
          projectId ?? "",
          key,
        )
        if (sameKey.length > 0) {
          const replace = input.action === "update" || input.supersedes === key
          if (replace) {
            for (const row of sameKey) {
              this.db.run(
                "UPDATE memories SET status = 'superseded', updated_at = ? WHERE id = ?",
                timestamp,
                row.id,
              )
              this.insertHistory(row.id, "superseded", row.content, content, `superseded by new memory (${key})`, timestamp)
            }
            outcome = "superseded"
          } else {
            status = "conflicted"
            outcome = "conflict"
            this.log.info("conflicting memory kept alongside the existing one", { key })
          }
        }
      }

      this.db.run(
        `INSERT INTO memories
           (scope, project_id, category, content, key, content_hash, importance, confidence, status,
            source_type, source_session_id, source_message_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        scope,
        projectId,
        input.category,
        content,
        key,
        hash,
        importance,
        confidence,
        status,
        input.source?.type ?? "manual",
        input.source?.sessionId ?? null,
        input.source?.messageId ?? null,
        timestamp,
        timestamp,
      )
      const inserted = this.db.get<{ id: number }>("SELECT last_insert_rowid() AS id")
      const id = inserted?.id
      if (typeof id !== "number") throw new Error("failed to read inserted memory id")

      this.insertHistory(id, outcome === "conflict" ? "conflict" : "created", null, content, input.supersedes ?? null, timestamp)
      const record = this.get(id)
      if (!record) throw new Error("inserted memory disappeared")
      this.log.debug("memory stored", { id, scope, outcome })
      return { outcome, record } as const
    })
  }

  async update(id: number, patch: UpdateMemoryPatch, reason?: string): Promise<UpdateMemoryResult> {
    const current = this.get(id)
    if (!current || current.status === "deleted") return { ok: false, reason: "not_found" }

    const nextContent = patch.content === undefined ? current.content : patch.content.trim()
    if (nextContent === "") return { ok: false, reason: "empty" }
    const nextHash = contentHash(nextContent)

    if (nextHash !== current.contentHash) {
      const collision = this.db.get<{ id: number }>(
        `SELECT id FROM memories
          WHERE scope = ? AND IFNULL(project_id,'') = ? AND content_hash = ?
            AND status IN ('active','conflicted') AND id <> ?
          LIMIT 1`,
        current.scope,
        current.projectId ?? "",
        nextHash,
        id,
      )
      if (collision) return { ok: false, reason: "duplicate" }
    }

    const timestamp = this.now()
    const category = patch.category ?? current.category
    const importance = clamp(Math.round(patch.importance ?? current.importance), 1, 5)
    const confidence = clamp(patch.confidence ?? current.confidence, 0, 1)
    const key = patch.key === undefined ? current.key : patch.key === null ? null : normalizeKey(patch.key)

    await this.db.tx(() => {
      this.db.run(
        `UPDATE memories
            SET content = ?, content_hash = ?, category = ?, importance = ?, confidence = ?, key = ?, updated_at = ?
          WHERE id = ?`,
        nextContent,
        nextHash,
        category,
        importance,
        confidence,
        key,
        timestamp,
        id,
      )
      this.insertHistory(id, "updated", current.content, nextContent, reason ?? null, timestamp)
    })

    const record = this.get(id)
    if (!record) return { ok: false, reason: "not_found" }
    return { ok: true, record }
  }

  async remove(id: number, reason?: string): Promise<boolean> {
    const current = this.get(id)
    if (!current || current.status === "deleted") return false
    const timestamp = this.now()
    await this.db.tx(() => {
      this.db.run("UPDATE memories SET status = 'deleted', updated_at = ? WHERE id = ?", timestamp, id)
      this.insertHistory(id, "deleted", current.content, null, reason ?? null, timestamp)
    })
    return true
  }

  async touch(ids: readonly number[]): Promise<void> {
    if (ids.length === 0) return
    const timestamp = this.now()
    await this.db.tx(() => {
      for (const id of ids) {
        this.db.run("UPDATE memories SET use_count = use_count + 1, last_used_at = ? WHERE id = ?", timestamp, id)
      }
    })
  }

  list(filter: MemoryFilter = {}): MemoryRecord[] {
    const { where, params } = this.buildFilter(filter, "m")
    const limit = clamp(filter.limit ?? 50, 1, 500)
    const sql = `SELECT m.* FROM memories m WHERE ${where} ORDER BY m.importance DESC, m.updated_at DESC LIMIT ?`
    return this.db.all<MemoryRow>(sql, ...params, limit).map(mapRow)
  }

  search(query: string, filter: MemoryFilter = {}): SearchHit[] {
    const limit = clamp(filter.limit ?? 10, 1, 100)
    const ftsQuery = buildFtsQuery(query)

    if (ftsQuery) {
      const { where, params } = this.buildFilter(filter, "m")
      const sql = `
        SELECT m.*, bm25(memories_fts) AS score
          FROM memories_fts
          JOIN memories m ON m.id = memories_fts.rowid
         WHERE memories_fts MATCH ? AND ${where}
         ORDER BY score ASC, m.importance DESC, m.updated_at DESC
         LIMIT ?`
      try {
        const rows = this.db.all<MemoryRow & { score: number }>(sql, ftsQuery, ...params, limit)
        if (rows.length > 0) return rows.map((row) => ({ ...mapRow(row), score: row.score }))
      } catch (error) {
        this.log.warn("FTS query failed, falling back to LIKE", { error: String(error) })
      }
    }

    return this.searchLike(query, filter, limit)
  }

  /** Distinct topic keys visible in this project, used to help the analyzer update facts. */
  keys(projectId: string | null, limit = 40): string[] {
    const rows = projectId
      ? this.db.all<{ key: string }>(
          `SELECT DISTINCT key FROM memories
            WHERE key IS NOT NULL AND status IN ('active','conflicted')
              AND (scope = 'global' OR project_id = ?)
            ORDER BY updated_at DESC LIMIT ?`,
          projectId,
          limit,
        )
      : this.db.all<{ key: string }>(
          `SELECT DISTINCT key FROM memories
            WHERE key IS NOT NULL AND status IN ('active','conflicted') AND scope = 'global'
            ORDER BY updated_at DESC LIMIT ?`,
          limit,
        )
    return rows.map((row) => row.key)
  }

  private searchLike(query: string, filter: MemoryFilter, limit: number): SearchHit[] {
    const trimmed = normalizeContent(query)
    if (trimmed === "") return []
    const { where, params } = this.buildFilter(filter, "m")
    const sql = `
      SELECT m.*, 0 AS score
        FROM memories m
       WHERE ${where} AND (lower(m.content) LIKE ? ESCAPE '\\' OR lower(m.key) LIKE ? ESCAPE '\\')
       ORDER BY m.importance DESC, m.updated_at DESC
       LIMIT ?`
    const pattern = likePattern(trimmed)
    return this.db
      .all<MemoryRow & { score: number }>(sql, ...params, pattern, pattern, limit)
      .map((row) => ({ ...mapRow(row), score: row.score }))
  }

  stats(projectId?: string | null): MemoryStats {
    const scoped = projectId
      ? this.db.all<{ status: string; scope: string; c: number }>(
          `SELECT status, scope, COUNT(*) AS c FROM memories
            WHERE scope = 'global' OR project_id = ?
            GROUP BY status, scope`,
          projectId,
        )
      : this.db.all<{ status: string; scope: string; c: number }>(
          "SELECT status, scope, COUNT(*) AS c FROM memories GROUP BY status, scope",
        )

    const byCategoryRows = projectId
      ? this.db.all<{ category: string; c: number }>(
          `SELECT category, COUNT(*) AS c FROM memories
            WHERE status IN ('active','conflicted') AND (scope = 'global' OR project_id = ?)
            GROUP BY category`,
          projectId,
        )
      : this.db.all<{ category: string; c: number }>(
          `SELECT category, COUNT(*) AS c FROM memories
            WHERE status IN ('active','conflicted')
            GROUP BY category`,
        )

    const byCategory: Record<string, number> = {}
    for (const row of byCategoryRows) byCategory[row.category] = row.c

    const sum = (status: string) => scoped.filter((row) => row.status === status).reduce((total, row) => total + row.c, 0)
    const sumScope = (scope: string) =>
      scoped.filter((row) => row.scope === scope && row.status !== "deleted").reduce((total, row) => total + row.c, 0)

    const range = projectId
      ? this.db.get<{ oldest: number | null; newest: number | null }>(
          `SELECT MIN(created_at) AS oldest, MAX(created_at) AS newest FROM memories
            WHERE scope = 'global' OR project_id = ?`,
          projectId,
        )
      : this.db.get<{ oldest: number | null; newest: number | null }>(
          "SELECT MIN(created_at) AS oldest, MAX(created_at) AS newest FROM memories",
        )

    return {
      total: scoped.reduce((total, row) => total + row.c, 0),
      active: sum("active"),
      conflicted: sum("conflicted"),
      superseded: sum("superseded"),
      deleted: sum("deleted"),
      global: sumScope("global"),
      project: sumScope("project"),
      byCategory,
      oldest: range?.oldest ?? null,
      newest: range?.newest ?? null,
    }
  }

  /** Deletes every live memory whose content matches the query. Returns the removed ids. */
  async forget(query: string, filter: MemoryFilter = {}): Promise<number[]> {
    const hits = this.search(query, { ...filter, limit: 100 })
    const removed: number[] = []
    for (const hit of hits) {
      if (await this.remove(hit.id, `forget: ${query}`)) removed.push(hit.id)
    }
    return removed
  }

  private buildFilter(filter: MemoryFilter, alias: string): { where: string; params: SqlValue[] } {
    const clauses: string[] = []
    const params: SqlValue[] = []

    const statuses = filter.includeSuperseded ? "('active','conflicted','superseded')" : "('active','conflicted')"
    clauses.push(`${alias}.status IN ${statuses}`)

    const scope = filter.scope ?? "both"
    if (scope === "global") {
      clauses.push(`${alias}.scope = 'global'`)
    } else if (scope === "project") {
      clauses.push(`${alias}.scope = 'project'`)
      if (filter.projectId) {
        clauses.push(`${alias}.project_id = ?`)
        params.push(filter.projectId)
      }
    } else if (filter.projectId) {
      clauses.push(`(${alias}.scope = 'global' OR ${alias}.project_id = ?)`)
      params.push(filter.projectId)
    }

    if (filter.categories && filter.categories.length > 0) {
      clauses.push(`${alias}.category IN (${filter.categories.map(() => "?").join(", ")})`)
      params.push(...filter.categories)
    }
    if (filter.minImportance !== undefined) {
      clauses.push(`${alias}.importance >= ?`)
      params.push(filter.minImportance)
    }

    return { where: clauses.join(" AND "), params }
  }

  private insertHistory(
    memoryId: number,
    action: MemoryHistoryEntry["action"],
    oldContent: string | null,
    newContent: string | null,
    reason: string | null,
    timestamp: number,
  ): void {
    this.db.run(
      `INSERT INTO memory_history (memory_id, action, old_content, new_content, reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      memoryId,
      action,
      oldContent,
      newContent,
      reason,
      timestamp,
    )
  }
}
