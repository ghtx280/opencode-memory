import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { AnalyzerChain } from "../src/analyzer/chain"
import type { Analysis } from "../src/analyzer/schema"
import { loadConfig } from "../src/config"
import { openMemoryDatabase, type MemoryDatabase } from "../src/db/database"
import { silentLogger } from "../src/logging"
import { MemoryStore } from "../src/memory/store"
import { WriteQueue } from "../src/queue/writer"
import { MemoryService } from "../src/service"

let directory: string
let db: MemoryDatabase
let store: MemoryStore
let queue: WriteQueue

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "opencode-memory-service-"))
  db = await openMemoryDatabase(join(directory, "memory.db"), silentLogger())
  store = new MemoryStore(db, silentLogger())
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
  queue = new WriteQueue(db, store, silentLogger(), { maxAttempts: 3 })
})

function fakeChain(result: Analysis | null, counter = { calls: 0 }): AnalyzerChain {
  return {
    analyze: async () => {
      counter.calls++
      return result ? { analysis: result, index: 0, label: "fake" } : null
    },
    status: () => [],
  } as unknown as AnalyzerChain
}

function serviceWith(chain: AnalyzerChain, overrides: Record<string, unknown> = {}): MemoryService {
  return new MemoryService({
    store,
    chain,
    queue,
    config: loadConfig({ analyzer: { timeoutMs: 1_000 }, ...overrides }),
    log: silentLogger(),
    projectId: "proj-1",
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
