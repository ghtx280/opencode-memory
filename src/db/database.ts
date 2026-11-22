import { mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import type { Logger } from "../logging"
import { MIGRATIONS } from "./migrations"
import { openDatabase, type SqliteDatabase, type SqlValue } from "./sqlite"

export interface MemoryDatabase {
  readonly raw: SqliteDatabase
  /** Serialized write transaction. All mutations go through this. */
  tx<T>(fn: () => T): Promise<T>
  read<T>(fn: () => T): T
  get<T>(sql: string, ...params: SqlValue[]): T | undefined
  all<T>(sql: string, ...params: SqlValue[]): T[]
  run(sql: string, ...params: SqlValue[]): void
  close(): void
}

function isMemoryPath(path: string): boolean {
  return path === ":memory:" || path.startsWith("file::memory:")
}

/** Expands a leading `~` because SQLite drivers treat it as a literal directory name. */
export function expandHome(path: string): string {
  if (path === "~") return homedir()
  if (path.startsWith("~/") || path.startsWith("~\\")) return join(homedir(), path.slice(2))
  return path
}

function migrate(db: SqliteDatabase, log: Logger): void {
  const row = db.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined
  const current = typeof row?.user_version === "number" ? row.user_version : 0
  const pending = MIGRATIONS.filter((migration) => migration.version > current).sort((a, b) => a.version - b.version)
  if (pending.length === 0) return

  for (const migration of pending) {
    log.info("applying migration", { version: migration.version, name: migration.name })
    db.exec("BEGIN IMMEDIATE")
    try {
      db.exec(migration.sql)
      db.exec(`PRAGMA user_version = ${migration.version}`)
      db.exec("COMMIT")
    } catch (error) {
      db.exec("ROLLBACK")
      throw error
    }
  }
}

export async function openMemoryDatabase(path: string, log: Logger): Promise<MemoryDatabase> {
  const resolved = expandHome(path)
  if (!isMemoryPath(resolved)) mkdirSync(dirname(resolved), { recursive: true })
  const raw = await openDatabase(resolved)

  raw.exec("PRAGMA journal_mode = WAL")
  raw.exec("PRAGMA synchronous = NORMAL")
  raw.exec("PRAGMA foreign_keys = ON")
  raw.exec("PRAGMA busy_timeout = 5000")

  migrate(raw, log)

  let queue: Promise<unknown> = Promise.resolve()

  const database: MemoryDatabase = {
    raw,
    tx<T>(fn: () => T): Promise<T> {
      const next = queue.then(() => {
        raw.exec("BEGIN IMMEDIATE")
        try {
          const result = fn()
          raw.exec("COMMIT")
          return result
        } catch (error) {
          try {
            raw.exec("ROLLBACK")
          } catch {
            // A failed rollback must not mask the original error.
          }
          throw error
        }
      })
      // Keep the queue alive even when a write fails.
      queue = next.catch(() => undefined)
      return next
    },
    read<T>(fn: () => T): T {
      return fn()
    },
    get<T>(sql: string, ...params: SqlValue[]): T | undefined {
      return raw.prepare(sql).get(...params) as T | undefined
    },
    all<T>(sql: string, ...params: SqlValue[]): T[] {
      return raw.prepare(sql).all(...params) as T[]
    },
    run(sql: string, ...params: SqlValue[]): void {
      raw.prepare(sql).run(...params)
    },
    close(): void {
      raw.close()
    },
  }

  return database
}
