import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { AnalyzerChain } from "../../src/analyzer/chain"
import { loadConfig, type MemoryConfig } from "../../src/config"
import { openMemoryDatabase, type MemoryDatabase } from "../../src/db/database"
import { Indexer, type SessionSnapshot } from "../../src/indexing/indexer"
import { KnowledgeStore } from "../../src/indexing/knowledge"
import { silentLogger } from "../../src/logging"

let directory: string
let db: MemoryDatabase
let knowledge: KnowledgeStore

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "opencode-memory-indexer-"))
  db = await openMemoryDatabase(join(directory, "memory.db"), silentLogger())
  knowledge = new KnowledgeStore(db, silentLogger())
})

afterAll(() => {
  db.close()
  rmSync(directory, { recursive: true, force: true })
})

beforeEach(() => {
  for (const table of ["sessions", "topics", "chunks", "indexed_messages", "forgotten_terms"]) {
    db.run(`DELETE FROM ${table}`)
  }
})

function snapshot(messages: SessionSnapshot["messages"], overrides: Partial<SessionSnapshot> = {}): SessionSnapshot {
  return {
    sessionId: "ses_a",
    projectId: "proj",
    title: "Test session",
    parentId: null,
    forkOf: null,
    agent: "build",
    model: "kilo/model",
    messages,
    ...overrides,
  }
}

function analysisFor(messages: SessionSnapshot["messages"]) {
  return {
    session: { summary: "Session about the database migration.", topics: ["database"] },
    items: messages.map((message) => ({
      messageId: message.id,
      summary: `Summary of ${message.id}`,
      facts: [{ content: `Fact from ${message.id}`, kind: "fact" as const }],
    })),
  }
}

function fakeChain(value: unknown, counter = { calls: 0 }): AnalyzerChain {
  return {
    run: async () => {
      counter.calls++
      return value ? { value, index: 0, label: "fake" } : null
    },
    analyze: async () => null,
    status: () => [],
  } as unknown as AnalyzerChain
}

function config(overrides: Record<string, unknown> = {}): MemoryConfig {
  return loadConfig({ indexing: { batchSize: 2, maxBatchesPerRun: 2, minMessages: 1, ...overrides } })
}

test("indexes messages into fragments, topics and a session summary", async () => {
  const messages = [
    { id: "msg_1", role: "user", text: "Please migrate us from Prisma to Kysely." },
    { id: "msg_2", role: "assistant", text: "Done. I updated the queries and the schema." },
  ]
  const indexer = new Indexer({
    knowledge,
    chain: fakeChain(analysisFor(messages)),
    config: config(),
    log: silentLogger(),
    readSession: async () => snapshot(messages),
  })

  const stats = await indexer.indexSession("ses_a")
  expect(stats.indexed).toBe(2)
  expect(stats.chunks).toBe(2)
  expect(stats.topics).toBe(2)

  const session = knowledge.getSession("ses_a")
  expect(session?.summary).toBe("Session about the database migration.")
  expect(session?.indexedThrough).toBe("msg_2")
  expect(knowledge.searchTopics("Fact", "proj").length).toBeGreaterThan(0)
  expect(knowledge.searchChunks("migrate", "proj").length).toBeGreaterThan(0)
})

test("skips messages that were already indexed", async () => {
  const messages = [{ id: "msg_1", role: "user", text: "Hello there." }]
  const counter = { calls: 0 }
  const indexer = new Indexer({
    knowledge,
    chain: fakeChain(analysisFor(messages), counter),
    config: config(),
    log: silentLogger(),
    readSession: async () => snapshot(messages),
  })

  await indexer.indexSession("ses_a")
  expect(counter.calls).toBe(1)
  const second = await indexer.indexSession("ses_a")
  expect(second.indexed).toBe(0)
  expect(second.skipped).toBe(1)
  expect(counter.calls).toBe(1)
})

test("re-indexes a message whose text changed", async () => {
  let text = "First version."
  const indexer = new Indexer({
    knowledge,
    chain: fakeChain({ session: { summary: "s", topics: [] }, items: [] }),
    config: config(),
    log: silentLogger(),
    readSession: async () => snapshot([{ id: "msg_1", role: "user", text }]),
  })

  await indexer.indexSession("ses_a")
  text = "Second version with more detail."
  const stats = await indexer.indexSession("ses_a")
  expect(stats.indexed).toBe(1)
})

test("falls back to local summaries when the analyzer fails", async () => {
  const messages = [{ id: "msg_1", role: "user", text: "Deploy with Docker Compose. Keep it simple." }]
  const indexer = new Indexer({
    knowledge,
    chain: fakeChain(null),
    config: config(),
    log: silentLogger(),
    readSession: async () => snapshot(messages),
  })

  const stats = await indexer.indexSession("ses_a")
  expect(stats.indexed).toBe(1)
  expect(stats.failed).toBe(1)
  const chunks = knowledge.searchChunks("Docker", "proj")
  expect(chunks).toHaveLength(1)
  expect(chunks[0]?.summary).toContain("Deploy with Docker Compose")
})

test("limits how much one run indexes and reports the remainder", async () => {
  const messages = Array.from({ length: 6 }, (_, index) => ({
    id: `msg_${index}`,
    role: "user",
    text: `Message number ${index}`,
  }))
  const indexer = new Indexer({
    knowledge,
    chain: fakeChain(analysisFor(messages)),
    config: config({ batchSize: 2, maxBatchesPerRun: 1 }),
    log: silentLogger(),
    readSession: async () => snapshot(messages),
  })

  const stats = await indexer.indexSession("ses_a")
  expect(stats.indexed).toBe(2)
  expect(stats.remaining).toBe(4)
})

test("ignores sessions below the minimum message count", async () => {
  const indexer = new Indexer({
    knowledge,
    chain: fakeChain(analysisFor([])),
    config: config({ minMessages: 3 }),
    log: silentLogger(),
    readSession: async () => snapshot([{ id: "msg_1", role: "user", text: "hi" }]),
  })
  const stats = await indexer.indexSession("ses_a")
  expect(stats.indexed).toBe(0)
})

test("does nothing when indexing is disabled", async () => {
  const indexer = new Indexer({
    knowledge,
    chain: fakeChain(analysisFor([])),
    config: config({ enabled: false }),
    log: silentLogger(),
    readSession: async () => snapshot([{ id: "msg_1", role: "user", text: "hi" }]),
  })
  expect((await indexer.indexSession("ses_a")).indexed).toBe(0)
})

test("keeps forgotten terms out of the index", async () => {
  knowledge.rememberForgottenTerm("August")
  const messages = [
    { id: "msg_1", role: "user", text: "The car broke down in August 2026." },
    { id: "msg_2", role: "user", text: "Deploy with Docker Compose." },
  ]
  const indexer = new Indexer({
    knowledge,
    chain: fakeChain(analysisFor(messages)),
    config: config(),
    log: silentLogger(),
    readSession: async () => snapshot(messages),
  })

  const stats = await indexer.indexSession("ses_a")
  expect(stats.indexed).toBe(2)
  expect(knowledge.searchChunks("August", "proj")).toHaveLength(0)
  expect(knowledge.searchChunks("Docker", "proj").length).toBeGreaterThan(0)
  expect(knowledge.searchTopics("August", "proj")).toHaveLength(0)
})
