/**
 * Minimal type declarations for Bun's SQLite module.
 *
 * OpenCode V2 runs plugins inside Bun, where `node:sqlite` is not available and
 * `bun:sqlite` is the supported driver. The plugin therefore selects the driver
 * at runtime; these declarations only exist so the TypeScript build can typecheck
 * the dynamic import.
 */
declare module "bun:sqlite" {
  export class Database {
    constructor(path: string, options?: { readonly?: boolean; create?: boolean })
    exec(sql: string): void
    close(): void
    query(sql: string): {
      all(...params: unknown[]): unknown[]
      get(...params: unknown[]): unknown
      run(...params: unknown[]): unknown
    }
  }
}
