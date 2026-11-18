/**
 * Minimal SQLite facade that works on both runtimes OpenCode can host plugins in:
 *  - Bun   -> `bun:sqlite`
 *  - Node  -> `node:sqlite`
 *
 * The facade intentionally exposes only the small surface the memory store needs so the
 * rest of the plugin never depends on a driver specific API.
 */

export type SqlValue = string | number | bigint | null | Uint8Array

export interface SqliteStatement {
  all(...params: SqlValue[]): unknown[]
  get(...params: SqlValue[]): unknown
  run(...params: SqlValue[]): void
}

export interface SqliteDatabase {
  exec(sql: string): void
  prepare(sql: string): SqliteStatement
  close(): void
}

interface NodeSqliteModule {
  DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => {
    exec(sql: string): void
    close(): void
    prepare(sql: string): {
      all(...params: SqlValue[]): unknown[]
      get(...params: SqlValue[]): unknown
      run(...params: SqlValue[]): unknown
    }
  }
}

interface BunSqliteModule {
  Database: new (path: string, options?: { readonly?: boolean; create?: boolean }) => {
    exec(sql: string): void
    close(): void
    query(sql: string): {
      all(...params: SqlValue[]): unknown[]
      get(...params: SqlValue[]): unknown
      run(...params: SqlValue[]): unknown
    }
  }
}

function isBun(): boolean {
  return typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
}

async function loadNodeSqlite(): Promise<NodeSqliteModule> {
  return (await import("node:sqlite")) as unknown as NodeSqliteModule
}

async function loadBunSqlite(): Promise<BunSqliteModule> {
  return (await import("bun:sqlite")) as unknown as BunSqliteModule
}

export async function openDatabase(path: string): Promise<SqliteDatabase> {
  if (isBun()) {
    const { Database } = await loadBunSqlite()
    const db = new Database(path, { create: true })
    return {
      exec: (sql) => db.exec(sql),
      prepare: (sql) => {
        const statement = db.query(sql)
        return {
          all: (...params) => statement.all(...params),
          get: (...params) => statement.get(...params),
          run: (...params) => {
            statement.run(...params)
          },
        }
      },
      close: () => db.close(),
    }
  }

  const { DatabaseSync } = await loadNodeSqlite()
  const db = new DatabaseSync(path)
  return {
    exec: (sql) => db.exec(sql),
    prepare: (sql) => {
      const statement = db.prepare(sql)
      return {
        all: (...params) => statement.all(...params),
        get: (...params) => statement.get(...params),
        run: (...params) => {
          statement.run(...params)
        },
      }
    },
    close: () => db.close(),
  }
}
