import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openDatabase, type SqliteDatabase } from "../../src/db/sqlite"

let directory: string
let db: SqliteDatabase

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "opencode-memory-test-"))
  db = await openDatabase(join(directory, "memory.db"))
})

afterAll(() => {
  db.close()
  rmSync(directory, { recursive: true, force: true })
})

test("creates tables and stores rows", () => {
  db.exec("CREATE TABLE facts (id INTEGER PRIMARY KEY, content TEXT NOT NULL)")
  db.prepare("INSERT INTO facts (content) VALUES (?)").run("user prefers TypeScript")
  const rows = db.prepare("SELECT content FROM facts").all() as { content: string }[]
  expect(rows).toHaveLength(1)
  expect(rows[0]?.content).toBe("user prefers TypeScript")
})

test("supports FTS5 virtual tables", () => {
  db.exec("CREATE VIRTUAL TABLE facts_fts USING fts5(content)")
  db.prepare("INSERT INTO facts_fts (content) VALUES (?)").run("user prefers Kysely over Prisma")
  const rows = db.prepare("SELECT content FROM facts_fts WHERE facts_fts MATCH ?").all("Kysely") as { content: string }[]
  expect(rows).toHaveLength(1)
  expect(rows[0]?.content).toContain("Kysely")
})

test("rolls back failed transactions", () => {
  db.exec("BEGIN")
  db.prepare("INSERT INTO facts (content) VALUES (?)").run("temporary")
  db.exec("ROLLBACK")
  const rows = db.prepare("SELECT content FROM facts").all() as { content: string }[]
  expect(rows.some((row) => row.content === "temporary")).toBe(false)
})
