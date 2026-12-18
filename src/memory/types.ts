import type { Category } from "../config"

export type Scope = "global" | "project"
export type MemoryStatus = "active" | "conflicted" | "superseded" | "deleted"
export type MemorySourceType = "conversation" | "assistant" | "session" | "manual" | "import"

export interface MemorySource {
  readonly type: MemorySourceType
  readonly sessionId?: string | null
  readonly messageId?: string | null
}

export interface MemoryRecord {
  readonly id: number
  readonly scope: Scope
  readonly projectId: string | null
  readonly category: Category
  readonly content: string
  readonly key: string | null
  readonly contentHash: string
  readonly importance: number
  readonly confidence: number
  readonly status: MemoryStatus
  readonly sourceType: MemorySourceType
  readonly sourceSessionId: string | null
  readonly sourceMessageId: string | null
  readonly createdAt: number
  readonly updatedAt: number
  readonly lastUsedAt: number | null
  readonly useCount: number
}

export interface MemoryHistoryEntry {
  readonly id: number
  readonly memoryId: number
  readonly action: "created" | "updated" | "superseded" | "deleted" | "conflict" | "restored"
  readonly oldContent: string | null
  readonly newContent: string | null
  readonly reason: string | null
  readonly createdAt: number
}

export interface AddMemoryInput {
  readonly scope: Scope
  readonly projectId?: string | null
  readonly category: Category
  readonly content: string
  readonly key?: string | null
  readonly importance?: number
  readonly confidence?: number
  readonly source?: MemorySource
  /** When set, live memories with this key are superseded by the new one. */
  readonly supersedes?: string | null
  /** `update` behaves like `supersedes` when a live memory shares the key. */
  readonly action?: "add" | "update"
}

export type AddMemoryOutcome = "created" | "updated" | "duplicate" | "superseded" | "conflict"

export interface AddMemoryResult {
  readonly outcome: AddMemoryOutcome
  readonly record: MemoryRecord
}

export interface MemoryFilter {
  readonly scope?: Scope | "both"
  readonly projectId?: string | null
  readonly categories?: readonly Category[]
  readonly minImportance?: number
  readonly limit?: number
  readonly offset?: number
  /** Explicit status filter. Overrides the default live-status filter and includeSuperseded. */
  readonly statuses?: readonly MemoryStatus[]
  readonly includeSuperseded?: boolean
}

export interface SearchHit extends MemoryRecord {
  /** Lower is better (SQLite bm25). */
  readonly score: number
}

export interface MemoryStats {
  readonly total: number
  readonly active: number
  readonly conflicted: number
  readonly superseded: number
  readonly deleted: number
  readonly global: number
  readonly project: number
  readonly byCategory: Readonly<Record<string, number>>
  readonly oldest: number | null
  readonly newest: number | null
}
