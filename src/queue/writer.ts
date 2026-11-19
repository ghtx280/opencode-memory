import type { MemoryDatabase } from "../db/database"
import type { Logger } from "../logging"
import type { MemoryStore } from "../memory/store"
import type { AddMemoryInput, Scope } from "../memory/types"

export type WriteJob =
  | { readonly kind: "fact"; readonly input: AddMemoryInput }
  | { readonly kind: "delete"; readonly scope: Scope; readonly projectId: string | null; readonly key: string }

interface PendingRow {
  id: number
  kind: string
  payload: string
  attempts: number
  next_attempt_at: number
}

export interface WriteQueueOptions {
  readonly maxAttempts?: number
  readonly now?: () => number
  readonly backoffMs?: (attempt: number) => number
  readonly batchSize?: number
  /** Set to false when the caller drives `flushOnce` itself (tests, maintenance). */
  readonly autoFlush?: boolean
}

const DEFAULT_BACKOFF = [1_000, 5_000, 30_000, 300_000, 1_800_000]

function defaultBackoff(attempt: number): number {
  return DEFAULT_BACKOFF[Math.min(attempt - 1, DEFAULT_BACKOFF.length - 1)] ?? 1_800_000
}

/**
 * Durable write queue.
 *
 * Jobs are stored in `pending_writes` before they are applied, so a crash or a
 * restart does not lose facts. A single flush runs at a time, which keeps writes
 * serialized together with the store's own transaction mutex.
 */
export class WriteQueue {
  private readonly maxAttempts: number
  private readonly now: () => number
  private readonly backoff: (attempt: number) => number
  private readonly batchSize: number
  private readonly autoFlush: boolean
  private running = false
  private stopped = false
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly db: MemoryDatabase,
    private readonly store: MemoryStore,
    private readonly log: Logger,
    options: WriteQueueOptions = {},
  ) {
    this.maxAttempts = options.maxAttempts ?? 5
    this.now = options.now ?? (() => Date.now())
    this.backoff = options.backoffMs ?? defaultBackoff
    this.batchSize = options.batchSize ?? 20
    this.autoFlush = options.autoFlush ?? true
  }

  async enqueue(job: WriteJob): Promise<void> {
    if (this.stopped) return
    const timestamp = this.now()
    await this.db.tx(() => {
      this.db.run(
        `INSERT INTO pending_writes (kind, payload, attempts, next_attempt_at, created_at)
         VALUES (?, ?, 0, ?, ?)`,
        job.kind,
        JSON.stringify(job),
        timestamp,
        timestamp,
      )
    })
    if (this.autoFlush) this.kick()
  }

  /** Processes every job that is due now. Returns how many rows were handled. */
  async flushOnce(): Promise<number> {
    if (this.running || this.stopped) return 0
    this.running = true
    let handled = 0
    try {
      const rows = this.db.all<PendingRow>(
        "SELECT * FROM pending_writes WHERE next_attempt_at <= ? ORDER BY id LIMIT ?",
        this.now(),
        this.batchSize,
      )
      for (const row of rows) {
        if (this.stopped) break
        handled++
        try {
          const job = JSON.parse(row.payload) as WriteJob
          await this.apply(job)
          this.db.run("DELETE FROM pending_writes WHERE id = ?", row.id)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          const attempts = row.attempts + 1
          if (attempts >= this.maxAttempts) {
            this.log.error("dropping a memory write after repeated failures", {
              id: row.id,
              kind: row.kind,
              attempts,
              error: message.slice(0, 300),
            })
            this.db.run("DELETE FROM pending_writes WHERE id = ?", row.id)
            continue
          }
          const nextAttempt = this.now() + this.backoff(attempts)
          this.db.run(
            "UPDATE pending_writes SET attempts = ?, next_attempt_at = ?, last_error = ? WHERE id = ?",
            attempts,
            nextAttempt,
            message.slice(0, 500),
            row.id,
          )
          this.log.warn("memory write failed; scheduled a retry", {
            id: row.id,
            attempts,
            retryAt: nextAttempt,
            error: message.slice(0, 300),
          })
        }
      }
    } finally {
      this.running = false
      this.scheduleNext()
    }
    return handled
  }

  /** Number of jobs waiting in the durable queue. */
  pending(): number {
    const row = this.db.get<{ c: number }>("SELECT COUNT(*) AS c FROM pending_writes")
    return row?.c ?? 0
  }

  /** Fire-and-forget flush used by hooks so a write never blocks the turn. */
  kick(): void {
    if (this.stopped || this.running) return
    void this.flushOnce().catch((error) => {
      this.log.error("write queue flush failed", { error: String(error) })
    })
  }

  stop(): void {
    this.stopped = true
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
  }

  private async apply(job: WriteJob): Promise<void> {
    if (job.kind === "fact") {
      const result = await this.store.add(job.input)
      this.log.debug("memory write applied", { id: result.record.id, outcome: result.outcome })
      return
    }
    if (job.kind === "delete") {
      const hits = this.store.search(job.key, {
        scope: job.scope,
        projectId: job.projectId,
        limit: 20,
      })
      const matches = hits.filter((hit) => hit.key === job.key)
      for (const match of matches) await this.store.remove(match.id, "analyzer delete")
      this.log.debug("memory delete applied", { key: job.key, removed: matches.length })
      return
    }
    throw new Error(`unknown write job kind: ${(job as { kind?: string }).kind ?? "?"}`)
  }

  private scheduleNext(): void {
    if (this.stopped || this.running) return
    const row = this.db.get<{ next: number | null }>(
      "SELECT MIN(next_attempt_at) AS next FROM pending_writes",
    )
    const next = row?.next
    if (typeof next !== "number") return
    const delay = Math.max(0, Math.min(next - this.now(), 60_000))
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.kick()
    }, delay)
    // Do not keep the process alive only for a retry timer.
    ;(this.timer as { unref?: () => void }).unref?.()
  }
}
