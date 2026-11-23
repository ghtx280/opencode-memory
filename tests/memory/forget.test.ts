import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openMemoryDatabase, type MemoryDatabase } from "../../src/db/database"
import { KnowledgeStore } from "../../src/indexing/knowledge"
import { silentLogger } from "../../src/logging"
import {
  addForgottenTerm,
  listForgottenTerms,
  matchesForgotten,
  normalizeForgottenTerm,
  removeForgottenTerm,
} from "../../src/memory/forget"

let directory: string
let db: MemoryDatabase
let knowledge: KnowledgeStore

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "opencode-memory-forget-"))
  db = await openMemoryDatabase(join(directory, "memory.db"), silentLogger())
  knowledge = new KnowledgeStore(db, silentLogger())
})

afterAll(() => {
  db.close()
  rmSync(directory, { recursive: true, force: true })
})

beforeEach(() => {
  for (const table of ["forgotten_terms", "sessions", "topics", "chunks"]) db.run(`DELETE FROM ${table}`)
})

test("normalizes and matches terms case-insensitively", () => {
  expect(normalizeForgottenTerm("  August   2026 ")).toBe("august 2026")
  expect(matchesForgotten("The breakdown was in August 2026", ["august"])).toBe(true)
  expect(matchesForgotten("The breakdown was in November", ["august"])).toBe(false)
  expect(matchesForgotten("anything", [])).toBe(false)
})

test("stores, lists and removes forgotten terms", () => {
  addForgottenTerm(db, "August")
  addForgottenTerm(db, "серпень")
  expect(listForgottenTerms(db).map((entry) => entry.term)).toEqual(["august", "серпень"])
  expect(removeForgottenTerm(db, "AUGUST")).toBe(true)
  expect(removeForgottenTerm(db, "august")).toBe(false)
  expect(listForgottenTerms(db).map((entry) => entry.term)).toEqual(["серпень"])
})

test("purges topics, fragments and session text for a term", async () => {
  const now = Date.now()
  db.run(
    "INSERT INTO sessions (session_id, project_id, title, summary, topics, message_count, chunk_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?)",
    "ses_a",
    "proj",
    "Car",
    "The breakdown was in August",
    "car, August",
    now,
    now,
  )
  db.run(
    "INSERT INTO topics (session_id, project_id, title, kind, source_message_id, created_at) VALUES (?, ?, ?, 'fact', ?, ?)",
    "ses_a",
    "proj",
    "The breakdown was in August",
    "msg_1",
    now,
  )
  db.run(
    "INSERT INTO topics (session_id, project_id, title, kind, created_at) VALUES (?, ?, ?, 'decision', ?)",
    "ses_a",
    "proj",
    "Project uses SQLite",
    now,
  )
  db.run(
    "INSERT INTO chunks (session_id, project_id, message_id, message_index, role, summary, preview, start_offset, end_offset, created_at) VALUES (?, ?, ?, 0, 'user', ?, ?, 0, 10, ?)",
    "ses_a",
    "proj",
    "msg_1",
    "Breakdown in August",
    "in August",
    now,
  )

  const purged = await knowledge.forgetEverywhere("august")
  expect(purged).toEqual({ topics: 1, chunks: 1, sessions: 1 })
  expect(knowledge.getSession("ses_a")?.summary).toBeNull()
  expect(knowledge.getSession("ses_a")?.topics).toBeNull()
  expect(knowledge.searchTopics("August", "proj")).toHaveLength(0)
  expect(knowledge.searchTopics("SQLite", "proj")).toHaveLength(1)
})
