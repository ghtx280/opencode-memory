import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { AnalyzerChain } from "../src/analyzer/chain"
import type { Analysis } from "../src/analyzer/schema"
import { loadConfig } from "../src/config"
import { openMemoryDatabase, type MemoryDatabase } from "../src/db/database"
import { KnowledgeStore } from "../src/indexing/knowledge"
import { silentLogger } from "../src/logging"
import { MemoryStore } from "../src/memory/store"
import { WriteQueue } from "../src/queue/writer"
import { MemoryService } from "../src/service"

let directory: string
let db: MemoryDatabase
let store: MemoryStore
let queue: WriteQueue
let knowledge: KnowledgeStore

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "opencode-memory-service-"))
  db = await openMemoryDatabase(join(directory, "memory.db"), silentLogger())
  store = new MemoryStore(db, silentLogger())
  knowledge = new KnowledgeStore(db, silentLogger())
})

afterAll(() => {
  queue.stop()
  db.close()
  rmSync(directory, { recursive: true, force: true })
})

beforeEach(() => {
  db.run("DELETE FROM memories")
  db.run("DELETE FROM memory_history")
  db.run("DELETE FROM pending_writes")
  db.run("DELETE FROM analyzed_messages")
  db.run("DELETE FROM sessions")
  db.run("DELETE FROM topics")
  db.run("DELETE FROM chunks")
  db.run("DELETE FROM indexed_messages")
  queue = new WriteQueue(db, store, silentLogger(), { maxAttempts: 3 })
})

function fakeChain(result: Analysis | null, counter = { calls: 0 }): AnalyzerChain {
  return {
    analyze: async () => {
      counter.calls++
      return result ? { value: result, index: 0, label: "fake" } : null
    },
    status: () => [],
  } as unknown as AnalyzerChain
}

function serviceWith(
  chain: AnalyzerChain,
  overrides: Record<string, unknown> = {},
  extra: { readOriginal?: (sessionId: string, messageId: string) => Promise<string | null> } = {},
): MemoryService {
  return new MemoryService({
    store,
    chain,
    queue,
    knowledge,
    config: loadConfig({ analyzer: { timeoutMs: 1_000 }, ...overrides }),
    log: silentLogger(),
    projectId: "proj-1",
    ...extra,
  })
}

const messages = (text: string, id = "msg_1") => [{ role: "user", id, content: [{ type: "text", text }] }]

const analysis = (partial: Partial<Analysis>): Analysis => ({
  write: { needed: false, facts: [] },
  retrieve: { needed: false, queries: [] },
  ...partial,
})

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 25))
  await queue.flushOnce()
}

test("injects memories found through the analyzer's queries", async () => {
  await store.add({ scope: "global", category: "technical", content: "User prefers Kysely over Prisma", key: "db" })
  const chain = fakeChain(
    analysis({
      retrieve: { needed: true, queries: [{ query: "Kysely", scope: "global" }] },
    }),
  )
  const service = serviceWith(chain)
  const block = await service.buildInjection({ sessionID: "ses_1", messages: messages("Which database library do I prefer?") })
  expect(block).toContain("Kysely")
  expect(block).toContain("<memory>")
})

test("writes facts from the analyzer through the queue", async () => {
  const chain = fakeChain(
    analysis({
      write: {
        needed: true,
        facts: [
          {
            content: "User uses bun instead of npm",
            category: "technical",
            scope: "global",
            importance: 4,
            action: "add",
            confidence: 0.9,
          },
        ],
      },
    }),
  )
  const service = serviceWith(chain)
  await service.buildInjection({ sessionID: "ses_1", messages: messages("Use bun in this repo") })
  await settle()

  const stored = store.search("bun")
  expect(stored).toHaveLength(1)
  expect(stored[0]?.content).toBe("User uses bun instead of npm")
  expect(stored[0]?.sourceSessionId).toBe("ses_1")
})

test("does not analyze the same prompt twice across service instances", async () => {
  const counter = { calls: 0 }
  const chain = fakeChain(
    analysis({
      write: {
        needed: true,
        facts: [
          {
            content: "User uses bun instead of npm",
            category: "technical",
            scope: "global",
            importance: 4,
            action: "add",
            confidence: 0.9,
          },
        ],
      },
    }),
    counter,
  )
  const first = serviceWith(chain)
  await first.buildInjection({ sessionID: "ses_1", messages: messages("Use bun in this repo") })
  await settle()

  const second = serviceWith(chain)
  await second.buildInjection({ sessionID: "ses_1", messages: messages("Use bun in this repo") })
  await settle()

  expect(counter.calls).toBe(1)
  expect(store.search("bun")).toHaveLength(1)
})

test("does not search when the analyzer says retrieval is not needed", async () => {
  await store.add({ scope: "global", category: "technical", content: "User prefers Kysely over Prisma" })
  const chain = fakeChain(analysis({}))
  const service = serviceWith(chain)
  const block = await service.buildInjection({ sessionID: "ses_1", messages: messages("Kysely or Prisma?") })
  expect(block).toBeNull()
})

test("falls back to local keyword recall when the analyzer is unavailable", async () => {
  await store.add({ scope: "global", category: "technical", content: "User prefers Kysely over Prisma" })
  const service = serviceWith(fakeChain(null))
  const block = await service.buildInjection({ sessionID: "ses_1", messages: messages("What did I say about Kysely?") })
  expect(block).toContain("Kysely")
})

test("injects at most once per user message", async () => {
  await store.add({ scope: "global", category: "technical", content: "User prefers Kysely over Prisma" })
  const counter = { calls: 0 }
  const chain = fakeChain(analysis({ retrieve: { needed: true, queries: [{ query: "Kysely", scope: "global" }] } }), counter)
  const service = serviceWith(chain)

  const first = await service.buildInjection({ sessionID: "ses_1", messages: messages("Kysely?") })
  const second = await service.buildInjection({ sessionID: "ses_1", messages: messages("Kysely?") })
  expect(first).toContain("Kysely")
  expect(second).toBeNull()
})

test("reuses the analysis started by the prompt hook", async () => {
  const counter = { calls: 0 }
  const chain = fakeChain(
    analysis({ retrieve: { needed: true, queries: [{ query: "Kysely", scope: "global" }] } }),
    counter,
  )
  const service = serviceWith(chain)
  await store.add({ scope: "global", category: "technical", content: "User prefers Kysely over Prisma" })

  service.startAnalysis("ses_1", "msg_1", "Kysely?")
  await service.buildInjection({ sessionID: "ses_1", messages: messages("Kysely?") })
  expect(counter.calls).toBe(1)
})

test("respects excluded sessions", async () => {
  await store.add({ scope: "global", category: "technical", content: "User prefers Kysely over Prisma" })
  const service = serviceWith(fakeChain(analysis({})), { privacy: { excludedSessions: ["ses_secret"] } })
  const block = await service.buildInjection({ sessionID: "ses_secret", messages: messages("Kysely?") })
  expect(block).toBeNull()
})

test("ignores /memory command messages", async () => {
  const service = serviceWith(fakeChain(analysis({})))
  const block = await service.buildInjection({ sessionID: "ses_1", messages: messages("/memory search kysely") })
  expect(block).toBeNull()
})

test("skips low-importance facts", async () => {
  const chain = fakeChain(
    analysis({
      write: {
        needed: true,
        facts: [
          { content: "User had coffee", category: "other", scope: "global", importance: 1, action: "add", confidence: 0.5 },
        ],
      },
    }),
  )
  const service = serviceWith(chain)
  await service.buildInjection({ sessionID: "ses_1", messages: messages("I had coffee") })
  await settle()
  expect(store.list({ scope: "global" })).toHaveLength(0)
})

test("adds decisions, sessions and excerpts from the knowledge index", async () => {
  knowledge.upsertSession({ sessionId: "ses_old", projectId: "proj-1", title: "Database migration" })
  await knowledge.replaceMessageKnowledge(
    "ses_old",
    "proj-1",
    "msg_old",
    0,
    "user",
    [{ summary: "Discussed the Kysely migration", preview: "We decided to migrate to Kysely", start: 0, end: 33 }],
    [
      {
        title: "Project migrates from Prisma to Kysely",
        kind: "decision",
        rationale: "type safety",
        sourceMessageId: "msg_old",
      },
    ],
  )

  const chain = fakeChain(
    analysis({ retrieve: { needed: true, queries: [{ query: "Kysely migration", scope: "project" }] } }),
  )
  const service = serviceWith(chain)
  const block = await service.buildInjection({
    sessionID: "ses_new",
    messages: messages("What did we decide about the database layer?"),
  })

  expect(block).toContain("Decisions and facts from earlier sessions")
  expect(block).toContain("Project migrates from Prisma to Kysely")
  expect(block).toContain("Earlier sessions in this project")
  expect(block).toContain("Database migration")
  expect(block).toContain("Excerpts from earlier messages")
})

test("fetches original fragments for the best excerpts", async () => {
  const original = "We decided to migrate to Kysely because Prisma types were too slow for us."
  knowledge.upsertSession({ sessionId: "ses_old", projectId: "proj-1", title: "Database migration" })
  await knowledge.replaceMessageKnowledge(
    "ses_old",
    "proj-1",
    "msg_old",
    0,
    "user",
    [{ summary: "Kysely decision", preview: "We decided to migrate…", start: 0, end: original.length }],
    [],
  )

  const chain = fakeChain(
    analysis({ retrieve: { needed: true, queries: [{ query: "Kysely migration", scope: "project" }] } }),
  )
  const service = serviceWith(chain, {}, { readOriginal: async () => original })
  const block = await service.buildInjection({
    sessionID: "ses_new",
    messages: messages("Remind me why we picked Kysely?"),
  })

  expect(block).toContain("Original fragments")
  expect(block).toContain("because Prisma types were too slow")
})


test("writes durable facts from the assistant answer with assistant provenance", async () => {
  const chain = fakeChain(
    analysis({
      write: {
        needed: true,
        facts: [
          {
            content: "User's OS is Fedora 43",
            category: "technical",
            scope: "global",
            importance: 4,
            action: "add",
            key: "os-version",
            confidence: 0.9,
          },
        ],
      },
    }),
  )
  const service = serviceWith(chain)
  await service.analyzeAssistantReply({
    sessionID: "ses_1",
    assistantMessageID: "msg_a1",
    question: "Яка в мене ОС?",
    answer: "У тебе Fedora 43.",
  })
  await settle()

  const stored = store.search("Fedora")
  expect(stored).toHaveLength(1)
  expect(stored[0]?.sourceType).toBe("assistant")
  expect(stored[0]?.sourceMessageId).toBe("msg_a1")
})

test("assistant analysis updates existing facts and never deletes", async () => {
  await store.add({ scope: "global", category: "technical", content: "User's OS is Windows 10", key: "os-version" })
  await store.add({ scope: "global", category: "technical", content: "Keep this fact", key: "keep-me" })
  const chain = fakeChain(
    analysis({
      write: {
        needed: true,
        facts: [
          {
            content: "User's OS is Fedora 43",
            category: "technical",
            scope: "global",
            importance: 4,
            action: "update",
            key: "os-version",
            confidence: 0.9,
          },
          {
            content: "Keep this fact",
            category: "technical",
            scope: "global",
            importance: 4,
            action: "delete",
            key: "keep-me",
            confidence: 0.9,
          },
        ],
      },
    }),
  )
  const service = serviceWith(chain)
  await service.analyzeAssistantReply({
    sessionID: "ses_1",
    assistantMessageID: "msg_a2",
    question: "Яка ОС?",
    answer: "Тепер Fedora 43.",
  })
  await settle()

  expect(store.search("Windows 10")).toHaveLength(0)
  expect(store.search("Fedora 43")).toHaveLength(1)
  expect(store.search("Keep this fact")).toHaveLength(1)
})

test("assistant answer is analyzed only once", async () => {
  const counter = { calls: 0 }
  const chain = fakeChain(analysis({}), counter)
  const service = serviceWith(chain)
  const input = { sessionID: "ses_1", assistantMessageID: "msg_a3", question: "q", answer: "a" }
  await service.analyzeAssistantReply(input)
  await service.analyzeAssistantReply(input)
  expect(counter.calls).toBe(1)
})
