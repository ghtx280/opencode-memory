import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openMemoryDatabase, type MemoryDatabase } from "../../src/db/database"
import { silentLogger } from "../../src/logging"
import { MemoryStore } from "../../src/memory/store"

let directory: string
let db: MemoryDatabase
let store: MemoryStore
let clock: number

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "opencode-memory-forget-"))
  db = await openMemoryDatabase(join(directory, "memory.db"), silentLogger())
  store = new MemoryStore(db, silentLogger(), () => clock, { keepHistory: false })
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

test("replaces a corrected fact completely", async () => {
  const first = await store.add({
    scope: "global",
    category: "personal",
    content: "The car broke down in August 2026",
    key: "car",
  })
  const second = await store.add({
    scope: "global",
    category: "personal",
    content: "The car broke down a week ago in November 2026",
    key: "car",
    action: "update",
  })

  expect(second.outcome).toBe("superseded")
  expect(store.history(first.record.id)).toEqual([])
  const live = store.list({ scope: "global" })
  expect(live).toHaveLength(1)
  expect(live[0]?.content).toContain("November")
  expect(live.some((record) => record.content.includes("August"))).toBe(false)
})

test("manual update leaves no old value behind", async () => {
  const created = await store.add({ scope: "global", category: "goals", content: "Wants to learn Rust" })
  await store.update(created.record.id, { content: "Wants to learn Go" }, "correction")

  expect(store.get(created.record.id)?.content).toBe("Wants to learn Go")
  expect(store.history(created.record.id)).toEqual([])
})

test("removal is permanent", async () => {
  const created = await store.add({ scope: "global", category: "other", content: "temporary fact" })
  expect(await store.remove(created.record.id)).toBe(true)

  expect(store.get(created.record.id)).toBeUndefined()
  expect(store.history(created.record.id)).toEqual([])
  expect(await store.remove(created.record.id)).toBe(false)
})

test("conflict resolution deletes the losing row", async () => {
  const first = await store.add({ scope: "global", category: "technical", content: "Deploys on Vercel", key: "hosting" })
  const second = await store.add({ scope: "global", category: "technical", content: "Deploys on Fly.io", key: "hosting" })

  const result = await store.resolve(second.record.id)
  expect(result.ok).toBe(true)
  expect(result.superseded).toEqual([first.record.id])
  expect(store.get(first.record.id)).toBeUndefined()
  expect(store.get(second.record.id)?.status).toBe("active")
})

test("keepHistory=true preserves the previous behaviour", async () => {
  const keepStore = new MemoryStore(db, silentLogger(), () => clock, { keepHistory: true })
  const first = await keepStore.add({ scope: "global", category: "technical", content: "Deploys on Vercel", key: "hosting" })
  await keepStore.add({
    scope: "global",
    category: "technical",
    content: "Deploys on Fly.io",
    key: "hosting",
    action: "update",
  })

  expect(keepStore.get(first.record.id)?.status).toBe("superseded")
  expect(keepStore.history(first.record.id).some((entry) => entry.action === "superseded")).toBe(true)
})
