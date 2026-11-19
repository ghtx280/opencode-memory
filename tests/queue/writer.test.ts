import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openMemoryDatabase, type MemoryDatabase } from "../../src/db/database"
import { silentLogger } from "../../src/logging"
import { MemoryStore } from "../../src/memory/store"
import { WriteQueue } from "../../src/queue/writer"

let directory: string
let db: MemoryDatabase
let store: MemoryStore
let queue: WriteQueue
let clock: number

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "opencode-memory-queue-"))
  db = await openMemoryDatabase(join(directory, "memory.db"), silentLogger())
  store = new MemoryStore(db, silentLogger())
})

afterAll(() => {
  queue.stop()
  db.close()
  rmSync(directory, { recursive: true, force: true })
})

beforeEach(() => {
  clock = 1_700_000_000_000
  db.run("DELETE FROM memories")
  db.run("DELETE FROM memory_history")
  db.run("DELETE FROM pending_writes")
  queue = new WriteQueue(db, store, silentLogger(), {
    now: () => clock,
    maxAttempts: 2,
    backoffMs: () => 1_000,
    autoFlush: false,
  })
})

test("applies a queued fact and clears the row", async () => {
  await queue.enqueue({
    kind: "fact",
    input: {
      scope: "global",
      category: "technical",
      content: "User uses bun",
      importance: 4,
      source: { type: "conversation", sessionId: "ses_1", messageId: "msg_1" },
    },
  })
  expect(queue.pending()).toBe(1)

  const handled = await queue.flushOnce()
  expect(handled).toBe(1)
  expect(queue.pending()).toBe(0)
  expect(store.list({ scope: "global" })).toHaveLength(1)
})

test("survives a restart: rows left in the table are picked up", async () => {
  db.run(
    `INSERT INTO pending_writes (kind, payload, attempts, next_attempt_at, created_at) VALUES (?, ?, 0, ?, ?)`,
    "fact",
    JSON.stringify({
      kind: "fact",
      input: { scope: "global", category: "other", content: "queued before restart" },
    }),
    clock,
    clock,
  )
  const restarted = new WriteQueue(db, store, silentLogger(), { now: () => clock, maxAttempts: 2, autoFlush: false })
  expect(restarted.pending()).toBe(1)
  await restarted.flushOnce()
  expect(restarted.pending()).toBe(0)
  expect(store.search("restart")).toHaveLength(1)
})

test("retries a failing job with backoff and drops it after the limit", async () => {
  // A project fact without a project id always fails in the store.
  await queue.enqueue({
    kind: "fact",
    input: { scope: "project", projectId: null, category: "other", content: "broken" },
  })

  await queue.flushOnce()
  let row = db.get<{ attempts: number; next_attempt_at: number }>("SELECT * FROM pending_writes")
  expect(row?.attempts).toBe(1)
  expect(row?.next_attempt_at).toBe(clock + 1_000)

  // Not due yet.
  expect(await queue.flushOnce()).toBe(0)

  clock += 2_000
  await queue.flushOnce()
  expect(queue.pending()).toBe(0)
})

test("deletes memories by key", async () => {
  await store.add({ scope: "global", category: "technical", content: "Deploys on Vercel", key: "hosting" })
  await queue.enqueue({ kind: "delete", scope: "global", projectId: null, key: "hosting" })
  await queue.flushOnce()
  expect(store.list({ scope: "global" })).toHaveLength(0)
})
