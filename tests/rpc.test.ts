import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { loadConfig } from "../src/config"
import { openMemoryDatabase, type MemoryDatabase } from "../src/db/database"
import { KnowledgeStore } from "../src/indexing/knowledge"
import { silentLogger } from "../src/logging"
import { MemoryStore } from "../src/memory/store"
import { buildMemoryOverview, listMemories } from "../src/rpc"
import type { MemoryService, ServiceDiagnostics } from "../src/service"

let directory: string
let db: MemoryDatabase
let store: MemoryStore
let knowledge: KnowledgeStore

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "opencode-memory-rpc-"))
  db = await openMemoryDatabase(join(directory, "memory.db"), silentLogger())
  store = new MemoryStore(db, silentLogger())
  knowledge = new KnowledgeStore(db, silentLogger())
})

afterAll(() => {
  db.close()
  rmSync(directory, { recursive: true, force: true })
})

beforeEach(() => {
  for (const table of [
    "memories",
    "memory_history",
    "sessions",
    "topics",
    "chunks",
    "indexed_messages",
    "forgotten_terms",
    "analyzed_messages",
    "pending_writes",
  ]) {
    db.run(`DELETE FROM ${table}`)
  }
})

const diagnostics: ServiceDiagnostics = {
  analyzer: [
    {
      index: 0,
      label: "opencode:groq/openai/gpt-oss-20b",
      healthy: true,
      retryAt: null,
      failures: 0,
      lastError: null,
    },
    {
      index: 1,
      label: "openai-compatible:example/secret-model",
      healthy: false,
      retryAt: 1_700_000_000_000,
      failures: 2,
      lastError: "timeout",
    },
  ],
  queued: 0,
  lastAnalysisAt: 1_700_000_000_000,
  lastAnalysisError: null,
}

const service = { diagnostics: () => diagnostics } as unknown as MemoryService

function testConfig() {
  return loadConfig({
    database: { path: join(directory, "memory.db") },
    analyzer: {
      chain: [
        { backend: "opencode", provider: "groq", model: "openai/gpt-oss-20b", timeoutMs: 20_000 },
        {
          backend: "openai-compatible",
          baseUrl: "https://example.test/v1",
          model: "secret-model",
          apiKey: "SECRET-TEST-KEY",
          apiKeyEnv: "TEST_KEY_ENV",
          structuredOutput: "json_schema",
          timeoutMs: 9_000,
        },
      ],
      timeoutMs: 25_000,
      cooldownMs: 300_000,
      maxRetries: 0,
      maxInputChars: 2_000,
    },
    privacy: { excludedSessions: ["ses_excluded"] },
    logging: { level: "info", file: join(directory, "memory.log"), daily: true, keepDays: 14, maxFileBytes: 5_242_880 },
  })
}

async function seed() {
  await store.add({ scope: "global", category: "technical", content: "User prefers Kysely for SQLite migrations" })
  await store.add({ scope: "project", projectId: "proj-1", category: "architecture", content: "Project A uses SQLite" })
  await store.add({ scope: "project", projectId: "proj-2", category: "architecture", content: "Other project uses Prisma" })
  await store.add({ scope: "project", projectId: "proj-1", category: "technical-decisions", content: "Deploys on Vercel", key: "hosting" })
  await store.add({ scope: "project", projectId: "proj-1", category: "technical-decisions", content: "Deploys on Fly.io", key: "hosting" })
  await store.add({ scope: "global", category: "other", content: "Will be deleted" }).then((result) => store.remove(result.record.id, "test"))

  knowledge.upsertSession({ sessionId: "ses_a", projectId: "proj-1", title: "Database migration" })
  knowledge.upsertSession({ sessionId: "ses_b", projectId: "proj-2", title: "Other work" })
  await knowledge.replaceMessageKnowledge(
    "ses_a",
    "proj-1",
    "msg_1",
    0,
    "user",
    [{ summary: "Migrating to Kysely", preview: "How do I migrate?", start: 0, end: 18 }],
    [{ title: "Project migrates to Kysely", kind: "decision", rationale: "Type safety", sourceMessageId: "msg_1" }],
  )
  knowledge.markIndexed("msg_1", "ses_a", "hash-1")
  knowledge.rememberForgottenTerm("secret-term")
}

test("builds a scoped overview without leaking analyzer API keys", async () => {
  await seed()
  const overview = buildMemoryOverview({
    database: db,
    store,
    knowledge,
    service,
    config: testConfig(),
    projectId: "proj-1",
    directory: "/work/project-a",
    databasePath: join(directory, "memory.db"),
  })

  expect(overview.plugin.id).toBe("opencode-memory")
  expect(overview.plugin.projectId).toBe("proj-1")
  expect(overview.plugin.directory).toBe("/work/project-a")
  expect(overview.plugin.enabled).toBe(true)

  expect(overview.stats.current.global).toBeGreaterThanOrEqual(1)
  expect(overview.stats.current.project).toBeGreaterThanOrEqual(3)
  expect(overview.stats.all.total).toBeGreaterThan(overview.stats.current.total)
  expect(overview.stats.current.deleted).toBeGreaterThanOrEqual(1)

  expect(overview.knowledge.current).toEqual({ sessions: 1, topics: 1, chunks: 1, indexedMessages: 1 })
  expect(overview.knowledge.all).toEqual({ sessions: 2, topics: 1, chunks: 1, indexedMessages: 1 })

  expect(overview.database.analyzedMessages).toBe(0)
  expect(overview.database.pendingWrites).toBe(0)
  expect(overview.database.forgottenTerms).toBe(1)
  expect(overview.database.memoryHistory).toBeGreaterThanOrEqual(1)
  expect(overview.forgottenTerms).toEqual(["secret-term"])

  expect(overview.diagnostics).toEqual(diagnostics)
  expect(overview.analyzer.chain).toEqual([
    {
      index: 1,
      backend: "opencode",
      provider: "groq",
      model: "openai/gpt-oss-20b",
      baseUrl: null,
      timeoutMs: 20_000,
    },
    {
      index: 2,
      backend: "openai-compatible",
      provider: null,
      model: "secret-model",
      baseUrl: "https://example.test/v1",
      timeoutMs: 9_000,
    },
  ])
  expect(JSON.stringify(overview)).not.toContain("SECRET-TEST-KEY")
  expect(JSON.stringify(overview)).not.toContain("TEST_KEY_ENV")

  expect(overview.config.scopes).toEqual({ global: true, project: true })
  expect(overview.config.privacy.excludedSessions).toEqual(["ses_excluded"])
  expect(overview.config.logging.file).toBe(join(directory, "memory.log"))
  expect(overview.categories.global).toContain("technical")
  expect(overview.categories.project).toContain("architecture")

  const recentContents = overview.recent.map((record) => record.content)
  expect(recentContents).toContain("Project A uses SQLite")
  expect(recentContents).not.toContain("Other project uses Prisma")
  expect(recentContents).not.toContain("Will be deleted")

  expect(overview.conflicts.length).toBeGreaterThanOrEqual(1)
  expect(overview.conflicts.every((record) => record.projectId === "proj-1")).toBe(true)
  expect(overview.sessions.map((session) => session.sessionId)).toEqual(["ses_a"])
})

test("lists memories with scope, project isolation, query and clamped limit", async () => {
  await seed()

  const both = listMemories(store, "proj-1", {})
  const bothContents = both.records.map((record) => record.content)
  expect(bothContents).toContain("User prefers Kysely for SQLite migrations")
  expect(bothContents).toContain("Project A uses SQLite")
  expect(bothContents).not.toContain("Other project uses Prisma")
  expect(bothContents).not.toContain("Will be deleted")

  const globalOnly = listMemories(store, "proj-1", { scope: "global" })
  expect(globalOnly.records.length).toBeGreaterThanOrEqual(1)
  expect(globalOnly.records.every((record) => record.scope === "global")).toBe(true)

  const projectOnly = listMemories(store, "proj-1", { scope: "project" })
  expect(projectOnly.records.every((record) => record.scope === "project" && record.projectId === "proj-1")).toBe(true)

  const searched = listMemories(store, "proj-1", { query: "  Kysely  " })
  expect(searched.records.map((record) => record.content)).toEqual(["User prefers Kysely for SQLite migrations"])
  expect(listMemories(store, "proj-1", { query: "Prisma" }).records).toEqual([])

  expect(listMemories(store, "proj-1", { limit: 0 }).records).toHaveLength(1)
  expect(listMemories(store, "proj-1", { limit: 10_000 }).records.length).toBeLessThanOrEqual(100)

  const page1 = listMemories(store, "proj-1", { limit: 2, offset: 0 })
  const page2 = listMemories(store, "proj-1", { limit: 2, offset: 2 })
  expect(page1.total).toBeGreaterThanOrEqual(4)
  expect(page1.records).toHaveLength(2)
  expect(page2.records).toHaveLength(2)
  expect(page1.records.map((record) => record.id)).not.toEqual(page2.records.map((record) => record.id))

  const conflicts = listMemories(store, "proj-1", { status: "conflicted" })
  expect(conflicts.records.length).toBeGreaterThanOrEqual(1)
  expect(conflicts.records.every((record) => record.status === "conflicted")).toBe(true)
  expect(conflicts.total).toBe(conflicts.records.length)

  const superseded = listMemories(store, "proj-1", { status: "superseded" })
  expect(superseded.records.every((record) => record.status === "superseded")).toBe(true)
})
