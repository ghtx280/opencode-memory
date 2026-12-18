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
  directory = mkdtempSync(join(tmpdir(), "opencode-memory-store-"))
  db = await openMemoryDatabase(join(directory, "memory.db"), silentLogger())
  store = new MemoryStore(db, silentLogger(), () => clock)
})

afterAll(() => {
  db.close()
  rmSync(directory, { recursive: true, force: true })
})

beforeEach(() => {
  clock = 1_700_000_000_000
  db.run("DELETE FROM memories")
  db.run("DELETE FROM memory_history")
  db.run("DELETE FROM analyzed_messages")
})

test("records analyzed prompts and forgets old ones", async () => {
  expect(store.wasAnalyzed("msg_1")).toBe(false)
  await store.markAnalyzed("msg_1")
  expect(store.wasAnalyzed("msg_1")).toBe(true)

  clock += 31 * 86_400_000
  await store.markAnalyzed("msg_2")
  expect(store.wasAnalyzed("msg_1")).toBe(false)
  expect(store.wasAnalyzed("msg_2")).toBe(true)
})

test("stores a global memory and reads it back", async () => {
  const result = await store.add({
    scope: "global",
    category: "technical",
    content: "User prefers Kysely over Prisma",
    importance: 4,
    source: { type: "conversation", sessionId: "ses_1", messageId: "msg_1" },
  })
  expect(result.outcome).toBe("created")
  const record = store.get(result.record.id)
  expect(record?.content).toBe("User prefers Kysely over Prisma")
  expect(record?.scope).toBe("global")
  expect(record?.importance).toBe(4)
  expect(record?.sourceSessionId).toBe("ses_1")
})

test("keeps projects isolated while global memory stays visible", async () => {
  await store.add({ scope: "global", category: "identity", content: "User is a TypeScript engineer" })
  await store.add({ scope: "project", projectId: "proj-a", category: "architecture", content: "Project A uses SQLite" })
  await store.add({ scope: "project", projectId: "proj-b", category: "architecture", content: "Project B uses Postgres" })

  const inA = store.search("project", { projectId: "proj-a" })
  const contents = inA.map((hit) => hit.content)
  expect(contents).toContain("Project A uses SQLite")
  expect(contents).not.toContain("Project B uses Postgres")

  const globalOnly = store.search("engineer", { scope: "global", projectId: "proj-b" })
  expect(globalOnly).toHaveLength(1)
})

test("deduplicates identical content", async () => {
  const first = await store.add({ scope: "global", category: "technical", content: "User uses bun" })
  const second = await store.add({ scope: "global", category: "technical", content: "  user   USES bun " })
  expect(first.outcome).toBe("created")
  expect(second.outcome).toBe("duplicate")
  expect(second.record.id).toBe(first.record.id)
})

test("supersedes an older fact with the same key when asked", async () => {
  const old = await store.add({
    scope: "global",
    category: "technical",
    content: "User uses npm",
    key: "package-manager",
  })
  const next = await store.add({
    scope: "global",
    category: "technical",
    content: "User uses bun",
    key: "package-manager",
    action: "update",
  })
  expect(next.outcome).toBe("superseded")

  const previous = store.get(old.record.id)
  expect(previous?.status).toBe("superseded")
  const history = store.history(old.record.id)
  expect(history.some((entry) => entry.action === "superseded")).toBe(true)
})

test("keeps conflicting facts side by side without merging", async () => {
  await store.add({ scope: "global", category: "technical", content: "Deploys on Vercel", key: "hosting" })
  const conflict = await store.add({
    scope: "global",
    category: "technical",
    content: "Deploys on Fly.io",
    key: "hosting",
  })
  expect(conflict.outcome).toBe("conflict")
  expect(conflict.record.status).toBe("conflicted")
  const live = store.list({ scope: "global" })
  expect(live).toHaveLength(2)
})

test("soft-deletes and keeps history", async () => {
  const created = await store.add({ scope: "global", category: "other", content: "temporary fact" })
  expect(await store.remove(created.record.id, "test")).toBe(true)
  expect(store.get(created.record.id)?.status).toBe("deleted")
  expect(store.list({ scope: "global" })).toHaveLength(0)
  expect(store.history(created.record.id).some((entry) => entry.action === "deleted")).toBe(true)
  expect(await store.remove(created.record.id)).toBe(false)
})

test("updates content and records the change", async () => {
  const created = await store.add({ scope: "global", category: "goals", content: "Wants to learn Rust" })
  const updated = await store.update(created.record.id, { content: "Wants to learn Go" }, "correction")
  expect(updated.ok).toBe(true)
  const history = store.history(created.record.id)
  const change = history.find((entry) => entry.action === "updated")
  expect(change?.oldContent).toBe("Wants to learn Rust")
  expect(change?.newContent).toBe("Wants to learn Go")
})

test("reports stats per project", async () => {
  await store.add({ scope: "global", category: "identity", content: "global one" })
  await store.add({ scope: "project", projectId: "proj-a", category: "todo", content: "project todo" })
  await store.add({ scope: "project", projectId: "proj-b", category: "todo", content: "other project todo" })

  const stats = store.stats("proj-a")
  expect(stats.active).toBe(2)
  expect(stats.global).toBe(1)
  expect(stats.project).toBe(1)
  expect(stats.byCategory.todo).toBe(1)
})

test("search falls back to LIKE for punctuation-only queries", () => {
  expect(store.search("!!!")).toEqual([])
})
