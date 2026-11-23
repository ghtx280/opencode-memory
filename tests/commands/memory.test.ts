import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseCommand, runMemoryCommand, type MemoryCommandDeps } from "../../src/commands/memory"
import { loadConfig } from "../../src/config"
import { openMemoryDatabase, type MemoryDatabase } from "../../src/db/database"
import { KnowledgeStore } from "../../src/indexing/knowledge"
import { silentLogger } from "../../src/logging"
import { MemoryStore } from "../../src/memory/store"

let directory: string
let db: MemoryDatabase
let deps: MemoryCommandDeps

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "opencode-memory-command-"))
  db = await openMemoryDatabase(join(directory, "memory.db"), silentLogger())
  deps = {
    store: new MemoryStore(db, silentLogger()),
    config: loadConfig({}),
    projectId: "proj-test",
    databasePath: join(directory, "memory.db"),
  }
})

afterAll(() => {
  db.close()
  rmSync(directory, { recursive: true, force: true })
})

beforeEach(() => {
  db.run("DELETE FROM memories")
  db.run("DELETE FROM memory_history")
  for (const table of ["forgotten_terms", "sessions", "topics", "chunks"]) db.run(`DELETE FROM ${table}`)
})

test("parses flags with and without equals", () => {
  const parsed = parseCommand("add prefers bun --scope=global --importance 4 --category technical")
  expect(parsed.name).toBe("add")
  expect(parsed.args).toEqual(["prefers", "bun"])
  expect(parsed.flags.scope).toBe("global")
  expect(parsed.flags.importance).toBe("4")
  expect(parsed.flags.category).toBe("technical")
})

test("shows an overview for an empty command", async () => {
  const text = await runMemoryCommand("", deps)
  expect(text).toContain("Memories:")
  expect(text).toContain("/memory search <query>")
})

test("adds, searches, inspects and deletes a memory", async () => {
  const added = await runMemoryCommand("add prefers Kysely over Prisma --category technical", deps)
  expect(added).toContain("created:")

  const found = await runMemoryCommand("search kysely", deps)
  expect(found).toContain("prefers Kysely over Prisma")

  const list = await runMemoryCommand("list", deps)
  expect(list).toContain("[global/technical]")

  const id = Number(added.match(/#(\d+)/)?.[1])
  expect(Number.isFinite(id)).toBe(true)

  const inspected = await runMemoryCommand(`inspect ${id}`, deps)
  expect(inspected).toContain("status: active")

  const deleted = await runMemoryCommand(`delete ${id}`, deps)
  expect(deleted).toContain("deleted")
  expect(await runMemoryCommand("list", deps)).toContain("No memories")
})

test("stores project memory when asked", async () => {
  const added = await runMemoryCommand("add uses SQLite for memory --scope project --category architecture", deps)
  expect(added).toContain("[project/architecture]")
  const list = await runMemoryCommand("list --scope project", deps)
  expect(list).toContain("uses SQLite for memory")
})

test("rejects unknown categories by falling back to other", async () => {
  const added = await runMemoryCommand("add something odd --category nonsense", deps)
  expect(added).toContain("[global/other]")
})

test("reports stats with scope counters", async () => {
  await runMemoryCommand("add global fact", deps)
  await runMemoryCommand("add project fact --scope project", deps)
  const stats = await runMemoryCommand("stats", deps)
  expect(stats).toContain("global 1")
  expect(stats).toContain("project 1")
})

test("forgets by query", async () => {
  await runMemoryCommand("add temporary note about zeta", deps)
  await runMemoryCommand("add permanent note about alpha", deps)
  const removed = await runMemoryCommand("forget zeta", deps)
  expect(removed).toContain("Deleted 1")
  const list = await runMemoryCommand("list", deps)
  expect(list).not.toContain("zeta")
  expect(list).toContain("alpha")
})

test("prints privacy information including the analyzer chain", async () => {
  const text = await runMemoryCommand("privacy", deps)
  expect(text).toContain("Never sent")
  expect(text).toContain("analyzer chain:")
})

test("unknown subcommands return help", async () => {
  const text = await runMemoryCommand("bogus", deps)
  expect(text).toContain("Unknown subcommand")
  expect(text).toContain("/memory stats")
})

test("shows analyzer diagnostics", async () => {
  const withDiagnostics: MemoryCommandDeps = {
    ...deps,
    diagnostics: () => ({
      analyzer: [
        { label: "kilo/a:free", healthy: true, retryAt: null, failures: 0, lastError: null },
        { label: "kilo/b:free", healthy: false, retryAt: Date.now() + 60_000, failures: 2, lastError: "HTTP 429" },
      ],
      queued: 3,
      lastAnalysisAt: Date.now(),
      lastAnalysisError: null,
    }),
  }
  const text = await runMemoryCommand("analyzer", withDiagnostics)
  expect(text).toContain("kilo/a:free")
  expect(text).toContain("cooldown")
  expect(text).toContain("HTTP 429")
  expect(text).toContain("queued writes: 3")
})

test("lists indexed sessions", async () => {
  const withIndex: MemoryCommandDeps = {
    ...deps,
    knowledge: {
      listSessions: () => [
        {
          sessionId: "ses_a",
          projectId: "proj-test",
          title: "Migration",
          summary: "Moved to Kysely",
          topics: "db",
          messageCount: 4,
          chunkCount: 3,
          indexedThrough: "msg_4",
          createdAt: Date.now(),
          updatedAt: Date.now(),
          parentId: null,
          forkOf: null,
        },
      ],
    } as never,
  }
  const text = await runMemoryCommand("sessions", withIndex)
  expect(text).toContain("ses_a")
  expect(text).toContain("Migration")
  expect(text).toContain("Moved to Kysely")
})

test("searches indexed topics", async () => {
  const withIndex: MemoryCommandDeps = {
    ...deps,
    knowledge: {
      searchTopics: () => [
        {
          id: 1,
          sessionId: "ses_a",
          projectId: "proj-test",
          title: "Project uses Kysely",
          summary: null,
          kind: "decision",
          rationale: "type safety",
          sourceMessageId: "msg_2",
          createdAt: Date.now(),
          score: -1,
        },
      ],
    } as never,
  }
  const text = await runMemoryCommand("topics Kysely", withIndex)
  expect(text).toContain("(decision) Project uses Kysely")
  expect(text).toContain("type safety")
  expect(text).toContain("ses_a/msg_2")
})

test("reindexes the current session or everything", async () => {
  const calls: string[] = []
  const withReindex: MemoryCommandDeps = {
    ...deps,
    sessionId: "ses_current",
    reindex: async (target) => {
      calls.push(target)
      return `reindexed ${target}`
    },
  }
  expect(await runMemoryCommand("reindex", withReindex)).toBe("reindexed ses_current")
  expect(await runMemoryCommand("reindex all", withReindex)).toBe("reindexed all")
  expect(await runMemoryCommand("reindex ses_x", withReindex)).toBe("reindexed ses_x")
  expect(calls).toEqual(["ses_current", "all", "ses_x"])
})

test("edit can change the scope of a record", async () => {
  const added = await deps.store.add({ scope: "project", projectId: "proj-test", category: "other", content: "project note", importance: 2 })
  const edited = await runMemoryCommand(`edit ${added.record.id} new project note --scope project`, deps)
  expect(edited).toContain("Memory #")
  expect(deps.store.get(added.record.id)?.scope).toBe("project")

  const moved = await runMemoryCommand(`edit ${added.record.id} moved to global --scope global`, deps)
  expect(moved).toContain("Memory #")
  const record = deps.store.get(added.record.id)
  expect(record?.scope).toBe("global")
  expect(record?.projectId).toBeNull()
})

test("lists and resolves conflicting memories", async () => {
  const first = await deps.store.add({
    scope: "global",
    category: "technical",
    content: "Deploys on Vercel",
    key: "hosting",
  })
  const second = await deps.store.add({
    scope: "global",
    category: "technical",
    content: "Deploys on Fly.io",
    key: "hosting",
  })

  const conflicts = await runMemoryCommand("conflicts", deps)
  expect(conflicts).toContain(`#${first.record.id}`)
  expect(conflicts).toContain(`#${second.record.id}`)

  const resolved = await runMemoryCommand(`resolve ${second.record.id}`, deps)
  expect(resolved).toContain("Resolved")
  expect(await runMemoryCommand("conflicts", deps)).toContain("No conflicting memories")
})

test("prunes stale memories in dry-run mode and with --apply", async () => {
  const old = await deps.store.add({ scope: "global", category: "other", content: "stale note", importance: 1 })
  db.run("UPDATE memories SET updated_at = ? WHERE id = ?", Date.now() - 200 * 86_400_000, old.record.id)

  const dry = await runMemoryCommand("prune --days 90", deps)
  expect(dry).toContain("Would prune")
  expect(dry).toContain("stale note")
  expect(deps.store.get(old.record.id)?.status).toBe("active")

  const applied = await runMemoryCommand("prune --days 90 --apply", deps)
  expect(applied).toContain("Pruned")
  expect(deps.store.get(old.record.id)?.status).toBe("deleted")
})

test("forget purges the index and blocks the term", async () => {
  const knowledge = new KnowledgeStore(db, silentLogger())
  const store = new MemoryStore(db, silentLogger(), undefined, { keepHistory: false })
  const now = Date.now()
  db.run(
    "INSERT INTO sessions (session_id, project_id, title, summary, topics, message_count, chunk_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)",
    "ses_a",
    "proj-test",
    "Car",
    "The car broke down in August",
    "car, August",
    now,
    now,
  )
  const created = await store.add({
    scope: "global",
    category: "personal",
    content: "The car broke down in August",
    key: "car",
  })
  const withKnowledge = { ...deps, store, knowledge }

  const out = await runMemoryCommand("forget August", withKnowledge)
  expect(out).toContain("will not be stored again")
  expect(out).toContain("1 session texts")
  expect(store.get(created.record.id)).toBeUndefined()
  expect(knowledge.getSession("ses_a")?.summary).toBeNull()
  expect(knowledge.forgottenTerms()).toContain("august")

  const undone = await runMemoryCommand("unforget August", withKnowledge)
  expect(undone).toContain("can be stored again")
  expect(knowledge.forgottenTerms()).toEqual([])
})
