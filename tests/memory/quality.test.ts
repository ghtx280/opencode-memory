import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openMemoryDatabase, type MemoryDatabase } from "../../src/db/database"
import { silentLogger } from "../../src/logging"
import { similarity } from "../../src/memory/normalize"
import { MemoryStore } from "../../src/memory/store"

let directory: string
let db: MemoryDatabase
let store: MemoryStore
let clock: number

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "opencode-memory-quality-"))
  db = await openMemoryDatabase(join(directory, "memory.db"), silentLogger())
  store = new MemoryStore(db, silentLogger(), () => clock, { dedupeThreshold: 0.7 })
})

afterAll(() => {
  db.close()
  rmSync(directory, { recursive: true, force: true })
})

beforeEach(() => {
  clock = 1_700_000_000_000
  db.run("DELETE FROM memories")
  db.run("DELETE FROM memory_history")
})

test("similarity compares token sets", () => {
  expect(similarity("user prefers Kysely over Prisma", "user prefers Kysely over Prisma")).toBe(1)
  expect(similarity("user prefers Kysely", "completely different topic")).toBe(0)
  expect(similarity("", "anything")).toBe(0)
  expect(similarity("user prefers Kysely over Prisma", "user prefers Kysely over Prisma for database work")).toBeGreaterThan(0.6)
})

test("merges near-duplicates instead of storing them twice", async () => {
  const first = await store.add({
    scope: "global",
    category: "technical",
    content: "User prefers Kysely over Prisma for database access",
    importance: 3,
    confidence: 0.6,
  })
  const second = await store.add({
    scope: "global",
    category: "technical",
    content: "User prefers Kysely over Prisma for database work",
    importance: 5,
    confidence: 0.9,
  })
  expect(first.outcome).toBe("created")
  expect(second.outcome).toBe("duplicate")
  expect(second.record.id).toBe(first.record.id)
  expect(second.record.importance).toBe(5)
  expect(second.record.confidence).toBe(0.9)
  expect(store.list({ scope: "global" })).toHaveLength(1)
  const history = store.history(first.record.id)
  expect(history.some((entry) => entry.reason === "near-duplicate merged")).toBe(true)
})

test("does not merge contradictions that share only a few words", async () => {
  await store.add({ scope: "global", category: "technical", content: "Deploys on Vercel", key: "hosting" })
  const conflict = await store.add({
    scope: "global",
    category: "technical",
    content: "Deploys on Fly.io",
    key: "hosting",
  })
  expect(conflict.outcome).toBe("conflict")
  expect(store.list({ scope: "global" })).toHaveLength(2)
})

test("resolves a conflict in favour of the chosen record", async () => {
  const first = await store.add({ scope: "global", category: "technical", content: "Deploys on Vercel", key: "hosting" })
  const second = await store.add({ scope: "global", category: "technical", content: "Deploys on Fly.io", key: "hosting" })

  const result = await store.resolve(second.record.id)
  expect(result.ok).toBe(true)
  expect(result.superseded).toEqual([first.record.id])
  expect(store.get(first.record.id)?.status).toBe("superseded")
  expect(store.get(second.record.id)?.status).toBe("active")
  expect(store.listConflicts()).toHaveLength(0)
})

test("resolves a conflict in favour of the alternative", async () => {
  const first = await store.add({ scope: "global", category: "technical", content: "Deploys on Vercel", key: "hosting" })
  const second = await store.add({ scope: "global", category: "technical", content: "Deploys on Fly.io", key: "hosting" })

  const result = await store.resolve(second.record.id, "other")
  expect(result.ok).toBe(true)
  expect(store.get(second.record.id)?.status).toBe("superseded")
  expect(store.get(first.record.id)?.status).toBe("active")
})

test("prunes old unused low-importance memories only", async () => {
  const old = await store.add({ scope: "global", category: "other", content: "Old temporary note", importance: 1 })
  const used = await store.add({ scope: "global", category: "other", content: "Old but used note", importance: 1 })
  const important = await store.add({ scope: "global", category: "goals", content: "Long-term goal", importance: 5 })
  await store.touch([used.record.id])

  clock += 100 * 86_400_000

  const dryRun = await store.prune({ olderThanDays: 90, maxImportance: 2, dryRun: true })
  expect(dryRun.map((record) => record.id)).toEqual([old.record.id])

  const removed = await store.prune({ olderThanDays: 90, maxImportance: 2 })
  expect(removed.map((record) => record.id)).toEqual([old.record.id])
  expect(store.get(old.record.id)?.status).toBe("deleted")
  expect(store.get(used.record.id)?.status).toBe("active")
  expect(store.get(important.record.id)?.status).toBe("active")
})

test("edit can change the scope of a record", async () => {
  const added = await store.add({ scope: "project", projectId: "proj-a", category: "other", content: "project note", importance: 2 })
  const result = await store.update(added.record.id, { content: "moved to global", scope: "global" }, "manual")
  expect(result.ok).toBe(true)
  const record = store.get(added.record.id)
  expect(record?.scope).toBe("global")
  expect(record?.projectId).toBeNull()
})
