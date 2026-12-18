import { Rpc } from "@opencode/plugin/rpc"
import {
  GLOBAL_CATEGORIES,
  PROJECT_CATEGORIES,
  type Category,
  type MemoryConfig,
} from "./config"
import type { MemoryDatabase } from "./db/database"
import type { KnowledgeStore, SessionRecord } from "./indexing/knowledge"
import type { MemoryStore } from "./memory/store"
import type { MemoryFilter, MemoryRecord, MemoryStats } from "./memory/types"
import type { MemoryService, ServiceDiagnostics } from "./service"

export interface MemoryRpcDeps {
  readonly database: MemoryDatabase
  readonly store: MemoryStore
  readonly knowledge: KnowledgeStore
  readonly service: MemoryService
  readonly config: MemoryConfig
  readonly projectId: string | null
  readonly directory: string
  readonly databasePath: string
}

export type MemoriesStatusFilter = "all" | "active" | "conflicted" | "superseded"

export interface MemoriesRpcInput {
  readonly query?: string
  readonly scope?: "both" | "global" | "project"
  readonly status?: MemoriesStatusFilter
  readonly limit?: number
  readonly offset?: number
}

export interface MemoriesRpcOutput {
  readonly records: MemoryRecord[]
  readonly total: number
  readonly limit: number
  readonly offset: number
}

export interface KnowledgeStats {
  readonly sessions: number
  readonly topics: number
  readonly chunks: number
  readonly indexedMessages: number
}

export interface MemoryOverview {
  readonly generatedAt: number
  readonly plugin: {
    readonly id: string
    readonly projectId: string | null
    readonly directory: string
    readonly databasePath: string
    readonly enabled: boolean
    readonly recallStep: MemoryConfig["ui"]["recallStep"]
  }
  readonly stats: {
    readonly current: MemoryStats
    readonly all: MemoryStats
  }
  readonly knowledge: {
    readonly current: KnowledgeStats
    readonly all: KnowledgeStats
  }
  readonly database: {
    readonly analyzedMessages: number
    readonly pendingWrites: number
    readonly forgottenTerms: number
    readonly memoryHistory: number
  }
  readonly diagnostics: ServiceDiagnostics
  readonly analyzer: {
    readonly chain: readonly {
      readonly index: number
      readonly backend: "opencode" | "openai-compatible"
      readonly provider: string | null
      readonly model: string
      readonly baseUrl: string | null
      readonly timeoutMs: number | null
    }[]
    readonly timeoutMs: number
    readonly cooldownMs: number
    readonly maxRetries: number
    readonly maxInputChars: number
  }
  readonly config: {
    readonly ui: MemoryConfig["ui"]
    readonly scopes: MemoryConfig["scopes"]
    readonly context: MemoryConfig["context"]
    readonly indexing: MemoryConfig["indexing"]
    readonly quality: MemoryConfig["quality"]
    readonly privacy: MemoryConfig["privacy"]
    readonly logging: {
      readonly level: MemoryConfig["logging"]["level"]
      readonly file: string | null
      readonly daily: boolean
      readonly keepDays: number
      readonly maxFileBytes: number
    }
  }
  readonly categories: {
    readonly global: readonly Category[]
    readonly project: readonly Category[]
  }
  readonly recent: readonly MemoryRecord[]
  readonly conflicts: readonly MemoryRecord[]
  readonly sessions: readonly SessionRecord[]
  readonly forgottenTerms: readonly string[]
}

export const MemoryRpc = Rpc.define({
  id: "opencode-memory",
  methods: {
    overview: {
      input: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      output: {
        type: "object",
      },
    },
    memories: {
      input: {
        type: "object",
        properties: {
          query: { type: "string" },
          scope: { type: "string", enum: ["both", "global", "project"] },
          status: { type: "string", enum: ["all", "active", "conflicted", "superseded"] },
          limit: { type: "number" },
          offset: { type: "number" },
        },
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          records: {
            type: "array",
            items: { type: "object" },
          },
          total: { type: "number" },
          limit: { type: "number" },
          offset: { type: "number" },
        },
        required: ["records"],
        additionalProperties: false,
      },
    },
    updateSettings: {
      input: {
        type: "object",
        properties: {
          patch: { type: "object" },
        },
        required: ["patch"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          error: { type: "string" },
        },
        required: ["ok"],
        additionalProperties: false,
      },
    },
    resetSettings: {
      input: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          error: { type: "string" },
        },
        required: ["ok"],
        additionalProperties: false,
      },
    },
  },
  events: {},
})

function count(database: MemoryDatabase, sql: string): number {
  return database.get<{ c: number }>(sql)?.c ?? 0
}

function knowledgeAllStats(database: MemoryDatabase): KnowledgeStats {
  return {
    sessions: count(database, "SELECT COUNT(*) AS c FROM sessions"),
    topics: count(database, "SELECT COUNT(*) AS c FROM topics"),
    chunks: count(database, "SELECT COUNT(*) AS c FROM chunks"),
    indexedMessages: count(database, "SELECT COUNT(*) AS c FROM indexed_messages"),
  }
}

export function buildMemoryOverview(deps: MemoryRpcDeps): MemoryOverview {
  const { database, store, knowledge, service, config, projectId } = deps
  const currentStats = store.stats(projectId)
  const allStats = store.stats()
  const currentKnowledge = projectId
    ? knowledge.stats(projectId)
    : { sessions: 0, topics: 0, chunks: 0, indexedMessages: 0 }
  const forgotten = knowledge.forgottenTerms()
  const diagnostics = service.diagnostics()

  return {
    generatedAt: Date.now(),
    plugin: {
      id: "opencode-memory",
      projectId,
      directory: deps.directory,
      databasePath: deps.databasePath,
      enabled: config.enabled,
      recallStep: config.ui.recallStep,
    },
    stats: {
      current: currentStats,
      all: allStats,
    },
    knowledge: {
      current: currentKnowledge,
      all: knowledgeAllStats(database),
    },
    database: {
      analyzedMessages: count(database, "SELECT COUNT(*) AS c FROM analyzed_messages"),
      pendingWrites: count(database, "SELECT COUNT(*) AS c FROM pending_writes"),
      forgottenTerms: count(database, "SELECT COUNT(*) AS c FROM forgotten_terms"),
      memoryHistory: count(database, "SELECT COUNT(*) AS c FROM memory_history"),
    },
    diagnostics,
    analyzer: {
      chain: config.analyzer.chain.map((entry, index) =>
        entry.backend === "opencode"
          ? {
              index: index + 1,
              backend: entry.backend,
              provider: entry.provider,
              model: entry.model,
              baseUrl: null,
              timeoutMs: entry.timeoutMs ?? null,
            }
          : {
              index: index + 1,
              backend: entry.backend,
              provider: null,
              model: entry.model,
              baseUrl: entry.baseUrl,
              timeoutMs: entry.timeoutMs ?? null,
            },
      ),
      timeoutMs: config.analyzer.timeoutMs,
      cooldownMs: config.analyzer.cooldownMs,
      maxRetries: config.analyzer.maxRetries,
      maxInputChars: config.analyzer.maxInputChars,
    },
    config: {
      ui: config.ui,
      scopes: config.scopes,
      context: config.context,
      indexing: config.indexing,
      quality: config.quality,
      privacy: config.privacy,
      logging: {
        level: config.logging.level,
        file: config.logging.file ?? null,
        daily: config.logging.daily,
        keepDays: config.logging.keepDays,
        maxFileBytes: config.logging.maxFileBytes,
      },
    },
    categories: {
      global: GLOBAL_CATEGORIES,
      project: PROJECT_CATEGORIES,
    },
    recent: store.list({ projectId, limit: 20 }),
    conflicts: store.listConflicts(projectId),
    sessions: projectId ? knowledge.listSessions(projectId, 10) : [],
    forgottenTerms: forgotten,
  }
}

export function listMemories(
  store: MemoryStore,
  projectId: string | null,
  input: MemoriesRpcInput,
): MemoriesRpcOutput {
  const query = typeof input.query === "string" ? input.query.trim() : ""
  const scope: MemoryFilter["scope"] =
    input.scope === "global" || input.scope === "project" || input.scope === "both" ? input.scope : "both"
  const rawLimit = typeof input.limit === "number" && Number.isFinite(input.limit) ? Math.trunc(input.limit) : 50
  const limit = Math.min(100, Math.max(1, rawLimit))
  const rawOffset = typeof input.offset === "number" && Number.isFinite(input.offset) ? Math.trunc(input.offset) : 0
  const offset = Math.max(0, rawOffset)

  const statusMap: Record<MemoriesStatusFilter, MemoryFilter["statuses"]> = {
    all: ["active", "conflicted"],
    active: ["active"],
    conflicted: ["conflicted"],
    superseded: ["superseded"],
  }
  const status: MemoriesStatusFilter =
    input.status === "active" ||
    input.status === "conflicted" ||
    input.status === "superseded" ||
    input.status === "all"
      ? input.status
      : "all"
  const statuses = statusMap[status]
  const baseFilter: MemoryFilter = { scope, projectId, statuses }
  const filter: MemoryFilter = { ...baseFilter, limit, offset }
  const records = query ? store.search(query, filter) : store.list(filter)
  const total = query ? store.countSearch(query, baseFilter) : store.count(baseFilter)
  return { records, total, limit, offset }
}
