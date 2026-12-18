import type { Category } from "../config"
import type { MemoryDatabase } from "../db/database"
import type { SqlValue } from "../db/sqlite"
import type { Logger } from "../logging"
import { buildFtsQuery, contentHash, likePattern, normalizeContent, normalizeKey, similarity } from "./normalize"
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
  /** Changes the record's scope; switching to a project requires an existing project id. */
  readonly scope?: Scope
}

export type UpdateMemoryResult =
  | { readonly ok: true; readonly record: MemoryRecord }
  | { readonly ok: false; readonly reason: "not_found" | "duplicate" | "empty" }

export interface MemoryStoreOptions {
  /** Jaccard similarity at or above this value counts as a duplicate. 1 disables it. */
  readonly dedupeThreshold?: number
  /** How many live rows to compare for near-duplicates. */
  readonly similarScanLimit?: number
  /**
   * Keep superseded/deleted rows and their old content. When false (plugin default),
   * a replaced fact is removed completely, so the old value cannot leak into context.
   */
  readonly keepHistory?: boolean
}

export interface ResolveResult {
  readonly ok: boolean
  readonly superseded: readonly number[]
}

export interface PruneOptions {
  readonly olderThanDays: number
  readonly maxImportance: number
  readonly projectId?: string | null
  readonly dryRun?: boolean
}

export class MemoryStore {
  private dedupeThreshold: number
  private similarScanLimit: number
  private keepHistory: boolean

  constructor(
    private readonly db: MemoryDatabase,
    private readonly log: Logger,
    private readonly now: () => number = () => Date.now(),
    options: MemoryStoreOptions = {},
  ) {
    this.dedupeThreshold = options.dedupeThreshold ?? 0.85
    this.similarScanLimit = options.similarScanLimit ?? 500
    this.keepHistory = options.keepHistory ?? true
  }

  /** Updates runtime options after settings change in the UI. */
  setOptions(options: Partial<Pick<MemoryStoreOptions, "keepHistory" | "dedupeThreshold" | "similarScanLimit">>): void {
    if (options.keepHistory !== undefined) this.keepHistory = options.keepHistory
    if (options.dedupeThreshold !== undefined) this.dedupeThreshold = options.dedupeThreshold
    if (options.similarScanLimit !== undefined) this.similarScanLimit = options.similarScanLimit
  }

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

      const nearDuplicate = this.findSimilar(content, scope, projectId)
      if (nearDuplicate && input.action !== "update" && !input.supersedes) {
        const mergedImportance = Math.max(nearDuplicate.importance, importance)
        const mergedConfidence = Math.max(nearDuplicate.confidence, confidence)
        this.db.run(
          "UPDATE memories SET importance = ?, confidence = ?, updated_at = ? WHERE id = ?",
          mergedImportance,
          mergedConfidence,
          timestamp,
          nearDuplicate.id,
        )
        if (this.keepHistory) {
          this.insertHistory(
            nearDuplicate.id,
            "updated",
            nearDuplicate.content,
            content,
            "near-duplicate merged",
            timestamp,
          )
        }
        this.log.debug("near-duplicate memory merged", { id: nearDuplicate.id })
        return {
          outcome: "duplicate",
          record: {
            ...mapRow(nearDuplicate),
            importance: mergedImportance,
            confidence: mergedConfidence,
            updatedAt: timestamp,
          },
        } as const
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
              this.drop(row.id, row.content, content, `superseded by new memory (${key})`, timestamp)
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
    const nextScope = patch.scope ?? current.scope
    const nextProjectId = nextScope === "global" ? null : (current.projectId ?? null)

    if (nextHash !== current.contentHash) {
      const collision = this.db.get<{ id: number }>(
        `SELECT id FROM memories
          WHERE scope = ? AND IFNULL(project_id,'') = ? AND content_hash = ?
            AND status IN ('active','conflicted') AND id <> ?
          LIMIT 1`,
        nextScope,
        nextProjectId ?? "",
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
            SET scope = ?, project_id = ?, content = ?, content_hash = ?, category = ?,
                importance = ?, confidence = ?, key = ?, updated_at = ?
          WHERE id = ?`,
        nextScope,
        nextProjectId,
        nextContent,
        nextHash,
        category,
        importance,
        confidence,
        key,
        timestamp,
        id,
      )
      if (this.keepHistory) {
        this.insertHistory(id, "updated", current.content, nextContent, reason ?? null, timestamp)
      } else {
        // Purge history left by older versions: it may still hold the replaced value.
        this.db.run("DELETE FROM memory_history WHERE memory_id = ?", id)
      }
    })

    const record = this.get(id)
    if (!record) return { ok: false, reason: "not_found" }
    return { ok: true, record }
  }

  async remove(id: number, reason?: string): Promise<boolean> {
    const current = this.get(id)
    if (!current || current.status === "deleted") return false
    const timestamp = this.now()
    if (!this.keepHistory) {
      await this.db.tx(() => {
        this.db.run("DELETE FROM memories WHERE id = ?", id)
        this.db.run("DELETE FROM memory_history WHERE memory_id = ?", id)
      })
      return true
    }
    await this.db.tx(() => {
      this.db.run("UPDATE memories SET status = 'deleted', updated_at = ? WHERE id = ?", timestamp, id)
      this.insertHistory(id, "deleted", current.content, null, reason ?? null, timestamp)
    })
    return true
  }

  /**
   * Removes a losing row. With keepHistory disabled (the plugin default) the row is deleted
   * outright, so a replaced value cannot leak back into context from history or superseded rows.
   */
  private drop(
    id: number,
    oldContent: string | null,
    newContent: string | null,
    reason: string,
    timestamp: number,
  ): void {
    if (this.keepHistory) {
      this.db.run("UPDATE memories SET status = 'superseded', updated_at = ? WHERE id = ?", timestamp, id)
      this.insertHistory(id, "superseded", oldContent, newContent, reason, timestamp)
      return
    }
    this.db.run("DELETE FROM memories WHERE id = ?", id)
    this.db.run("DELETE FROM memory_history WHERE memory_id = ?", id)
  }

  /** Conflicting memories grouped by their key, for /memory conflicts. */
  listConflicts(projectId?: string | null): MemoryRecord[] {
    const rows = projectId
      ? this.db.all<MemoryRow>(
          `SELECT * FROM memories
            WHERE status IN ('active','conflicted') AND key IS NOT NULL
              AND (scope = 'global' OR project_id = ?)
            ORDER BY key, updated_at DESC`,
          projectId,
        )
      : this.db.all<MemoryRow>(
          `SELECT * FROM memories
            WHERE status IN ('active','conflicted') AND key IS NOT NULL
            ORDER BY key, updated_at DESC`,
        )

    const groups = new Map<string, MemoryRow[]>()
    for (const row of rows) {
      const groupKey = `${row.scope}|${row.project_id ?? ""}|${row.key ?? ""}`
      const group = groups.get(groupKey)
      if (group) group.push(row)
      else groups.set(groupKey, [row])
    }

    const conflicts: MemoryRow[] = []
    for (const group of groups.values()) if (group.length > 1) conflicts.push(...group)
    return conflicts.map(mapRow)
  }

  /**
   * Resolves a conflict by keeping one memory and superseding the others with the same key.
   * `keep: "other"` keeps the newest alternative instead of the given record.
   */
  async resolve(id: number, keep: "this" | "other" = "this"): Promise<ResolveResult> {
    const current = this.get(id)
    if (!current || !current.key || current.status === "deleted" || current.status === "superseded") {
      return { ok: false, superseded: [] }
    }

    const alternatives = this.db.all<MemoryRow>(
      `SELECT * FROM memories
        WHERE scope = ? AND IFNULL(project_id,'') = ? AND key = ?
          AND status IN ('active','conflicted') AND id <> ?
        ORDER BY updated_at DESC`,
      current.scope,
      current.projectId ?? "",
      current.key,
      id,
    )

    if (keep === "other" && alternatives.length === 0) return { ok: false, superseded: [] }

    const timestamp = this.now()
    const superseded: number[] = []

    await this.db.tx(() => {
      if (keep === "other") {
        const chosen = alternatives[0]
        if (!chosen) return
        this.drop(id, current.content, chosen.content, "conflict resolved in favour of another memory", timestamp)
        superseded.push(id)
        for (const row of alternatives) {
          if (row.id === chosen.id) {
            if (row.status !== "active") {
              this.db.run("UPDATE memories SET status = 'active', updated_at = ? WHERE id = ?", timestamp, row.id)
              if (this.keepHistory) {
                this.insertHistory(row.id, "restored", row.content, row.content, "conflict resolved", timestamp)
              }
            }
            continue
          }
          this.drop(row.id, row.content, chosen.content, "conflict resolved", timestamp)
          superseded.push(row.id)
        }
        return
      }

      if (current.status !== "active") {
        this.db.run("UPDATE memories SET status = 'active', updated_at = ? WHERE id = ?", timestamp, id)
        if (this.keepHistory) {
          this.insertHistory(id, "restored", current.content, current.content, "conflict resolved", timestamp)
        }
      }
      for (const row of alternatives) {
        this.drop(row.id, row.content, current.content, "conflict resolved", timestamp)
        superseded.push(row.id)
      }
    })

    return { ok: true, superseded }
  }

  /**
   * Soft-deletes old, never-used, low-importance memories.
   * Returns the matching records; with `dryRun` nothing is deleted.
   */
  async prune(options: PruneOptions): Promise<MemoryRecord[]> {
    const cutoff = this.now() - Math.max(1, options.olderThanDays) * 86_400_000
    const rows = this.db.all<MemoryRow>(
      `SELECT * FROM memories
        WHERE status IN ('active','conflicted')
          AND updated_at < ? AND importance <= ? AND use_count = 0
          AND (scope = 'global' OR project_id = ?)
        ORDER BY updated_at ASC LIMIT 200`,
      cutoff,
      Math.max(1, Math.min(5, options.maxImportance)),
      options.projectId ?? "",
    )
    if (options.dryRun) return rows.map(mapRow)

    const removed: MemoryRecord[] = []
    for (const row of rows) {
      const ok = await this.remove(row.id, `prune: unused since ${new Date(cutoff).toISOString().slice(0, 10)}`)
      if (ok) removed.push(mapRow(row))
    }
    return removed
  }

  private findSimilar(content: string, scope: Scope, projectId: string | null): MemoryRow | undefined {
    if (this.dedupeThreshold >= 1) return undefined
    const rows = this.db.all<MemoryRow>(
      `SELECT * FROM memories
        WHERE scope = ? AND IFNULL(project_id,'') = ? AND status IN ('active','conflicted')
        LIMIT ?`,
      scope,
      projectId ?? "",
      this.similarScanLimit,
    )
    let best: MemoryRow | undefined
    let bestScore = 0
    for (const row of rows) {
      const score = similarity(content, row.content)
      if (score > bestScore) {
        bestScore = score
        best = row
      }
    }
    return bestScore >= this.dedupeThreshold ? best : undefined
  }

  /** True when this prompt was already analyzed, so a restart cannot analyze it twice. */
  wasAnalyzed(messageId: string): boolean {
    const row = this.db.get<{ message_id: string }>("SELECT message_id FROM analyzed_messages WHERE message_id = ?", messageId)
    return row !== undefined && row !== null
  }

  /** Records a successfully analyzed prompt and drops entries older than `keepDays`. */
  async markAnalyzed(messageId: string, keepDays = 30): Promise<void> {
    const timestamp = this.now()
    await this.db.tx(() => {
      this.db.run("INSERT OR REPLACE INTO analyzed_messages (message_id, analyzed_at) VALUES (?, ?)", messageId, timestamp)
      this.db.run("DELETE FROM analyzed_messages WHERE analyzed_at < ?", timestamp - keepDays * 86_400_000)
    })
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
    const offset = Math.max(0, Math.trunc(filter.offset ?? 0))
    const sql = `SELECT m.* FROM memories m WHERE ${where} ORDER BY m.importance DESC, m.updated_at DESC LIMIT ? OFFSET ?`
    return this.db.all<MemoryRow>(sql, ...params, limit, offset).map(mapRow)
  }

  /** Counts records that match the same filter as list(). */
  count(filter: MemoryFilter = {}): number {
    const { where, params } = this.buildFilter(filter, "m")
    return this.db.get<{ c: number }>(`SELECT COUNT(*) AS c FROM memories m WHERE ${where}`, ...params)?.c ?? 0
  }

  search(query: string, filter: MemoryFilter = {}): SearchHit[] {
    const limit = clamp(filter.limit ?? 10, 1, 100)
    const offset = Math.max(0, Math.trunc(filter.offset ?? 0))
    const ftsQuery = buildFtsQuery(query)

    if (ftsQuery) {
      const { where, params } = this.buildFilter(filter, "m")
      const sql = `
        SELECT m.*, bm25(memories_fts) AS score
          FROM memories_fts
          JOIN memories m ON m.id = memories_fts.rowid
         WHERE memories_fts MATCH ? AND ${where}
         ORDER BY score ASC, m.importance DESC, m.updated_at DESC
         LIMIT ? OFFSET ?`
      try {
        const rows = this.db.all<MemoryRow & { score: number }>(sql, ftsQuery, ...params, limit, offset)
        if (rows.length > 0) return rows.map((row) => ({ ...mapRow(row), score: row.score }))
        const total =
          this.db.get<{ c: number }>(
            `SELECT COUNT(*) AS c
               FROM memories_fts
               JOIN memories m ON m.id = memories_fts.rowid
              WHERE memories_fts MATCH ? AND ${where}`,
            ftsQuery,
            ...params,
          )?.c ?? 0
        // The FTS index matched rows, but this page is past the end; do not fall back to LIKE.
        if (total > 0) return []
      } catch (error) {
        this.log.warn("FTS query failed, falling back to LIKE", { error: String(error) })
      }
    }

    return this.searchLike(query, filter, limit, offset)
  }

  /** Counts records that match the same query and filter as search(). */
  countSearch(query: string, filter: MemoryFilter = {}): number {
    const ftsQuery = buildFtsQuery(query)
    if (ftsQuery) {
      const { where, params } = this.buildFilter(filter, "m")
      try {
        const row = this.db.get<{ c: number }>(
          `SELECT COUNT(*) AS c
             FROM memories_fts
             JOIN memories m ON m.id = memories_fts.rowid
            WHERE memories_fts MATCH ? AND ${where}`,
          ftsQuery,
          ...params,
        )
        if (row && row.c > 0) return row.c
      } catch (error) {
        this.log.warn("FTS count failed, falling back to LIKE", { error: String(error) })
      }
    }
    const trimmed = normalizeContent(query)
    if (trimmed === "") return 0
    const { where, params } = this.buildFilter(filter, "m")
    const pattern = likePattern(trimmed)
    return (
      this.db.get<{ c: number }>(
        `SELECT COUNT(*) AS c FROM memories m
          WHERE ${where} AND (lower(m.content) LIKE ? ESCAPE '\\' OR lower(m.key) LIKE ? ESCAPE '\\')`,
        ...params,
        pattern,
        pattern,
      )?.c ?? 0
    )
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

  private searchLike(query: string, filter: MemoryFilter, limit: number, offset: number): SearchHit[] {
    const trimmed = normalizeContent(query)
    if (trimmed === "") return []
    const { where, params } = this.buildFilter(filter, "m")
    const sql = `
      SELECT m.*, 0 AS score
        FROM memories m
       WHERE ${where} AND (lower(m.content) LIKE ? ESCAPE '\\' OR lower(m.key) LIKE ? ESCAPE '\\')
       ORDER BY m.importance DESC, m.updated_at DESC
       LIMIT ? OFFSET ?`
    const pattern = likePattern(trimmed)
    return this.db
      .all<MemoryRow & { score: number }>(sql, ...params, pattern, pattern, limit, offset)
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

    if (filter.statuses && filter.statuses.length > 0) {
      clauses.push(`${alias}.status IN (${filter.statuses.map(() => "?").join(", ")})`)
      params.push(...filter.statuses)
    } else {
      const statuses = filter.includeSuperseded ? "('active','conflicted','superseded')" : "('active','conflicted')"
      clauses.push(`${alias}.status IN ${statuses}`)
    }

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
    if (!this.keepHistory) return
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
