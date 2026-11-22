import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openMemoryDatabase, type MemoryDatabase } from "../../src/db/database"
import { KnowledgeStore } from "../../src/indexing/knowledge"
import { silentLogger } from "../../src/logging"

let directory: string
let db: MemoryDatabase
let knowledge: KnowledgeStore

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "opencode-memory-knowledge-"))
  db = await openMemoryDatabase(join(directory, "memory.db"), silentLogger())
  knowledge = new KnowledgeStore(db, silentLogger())
})

afterAll(() => {
  db.close()
  rmSync(directory, { recursive: true, force: true })
})

beforeEach(() => {
  for (const table of ["sessions", "topics", "chunks", "indexed_messages"]) {
    db.run(`DELETE FROM ${table}`)
  }
})

function seed() {
  knowledge.upsertSession({ sessionId: "ses_a", projectId: "proj", title: "Database migration" })
  knowledge.upsertSession({ sessionId: "ses_b", projectId: "other", title: "Unrelated work" })
}

test("upserts sessions and searches them", () => {
  seed()
  const hits = knowledge.searchSessions("migration", "proj")
  expect(hits).toHaveLength(1)
  expect(hits[0]?.sessionId).toBe("ses_a")
  expect(knowledge.searchSessions("migration", "other")).toHaveLength(0)
})

test("stores topics and fragments per message and replaces them on re-index", async () => {
  seed()
  await knowledge.replaceMessageKnowledge("ses_a", "proj", "msg_1", 0, "user", [
    { summary: "User asks about migrating to Kysely", preview: "How do I migrate to Kysely?", start: 0, end: 30 },
  ], [
    { title: "Project migrates from Prisma to Kysely", kind: "decision", rationale: "Type safety", sourceMessageId: "msg_1" },
  ])

  expect(knowledge.searchTopics("Kysely", "proj")).toHaveLength(1)
  expect(knowledge.searchChunks("migrating", "proj")).toHaveLength(1)

  await knowledge.replaceMessageKnowledge("ses_a", "proj", "msg_1", 0, "user", [
    { summary: "Updated summary", preview: "Updated preview", start: 0, end: 10 },
  ], [])

  expect(knowledge.searchTopics("Kysely", "proj")).toHaveLength(0)
  expect(knowledge.searchChunks("migrating", "proj")).toHaveLength(0)
  expect(knowledge.searchChunks("Updated", "proj")).toHaveLength(1)
})

test("tracks indexed message hashes", () => {
  seed()
  knowledge.markIndexed("msg_1", "ses_a", "hash-1")
  expect(knowledge.indexedHash("msg_1")).toBe("hash-1")
  knowledge.markIndexed("msg_1", "ses_a", "hash-2")
  expect(knowledge.indexedHash("msg_1")).toBe("hash-2")
})

test("reports stats for a project", async () => {
  seed()
  await knowledge.replaceMessageKnowledge("ses_a", "proj", "msg_1", 0, "user", [
    { summary: "one", preview: "one", start: 0, end: 3 },
  ], [{ title: "decision", kind: "decision", sourceMessageId: "msg_1" }])
  knowledge.markIndexed("msg_1", "ses_a", "h")

  const stats = knowledge.stats("proj")
  expect(stats.sessions).toBe(1)
  expect(stats.topics).toBe(1)
  expect(stats.chunks).toBe(1)
  expect(stats.indexedMessages).toBe(1)
})

test("deletes all knowledge for a session", async () => {
  seed()
  await knowledge.replaceMessageKnowledge("ses_a", "proj", "msg_1", 0, "user", [
    { summary: "one", preview: "one", start: 0, end: 3 },
  ], [])
  await knowledge.deleteSessionKnowledge("ses_a")
  expect(knowledge.getSession("ses_a")).toBeUndefined()
  expect(knowledge.stats("proj").chunks).toBe(0)
})
