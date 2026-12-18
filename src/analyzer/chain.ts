import type { AnalyzerEntry } from "../config"
import type { Logger } from "../logging"
import type { AnalyzerBackend } from "./backends"
import { parseAnalysis, type Analysis } from "./schema"

export interface ChainEntry {
  readonly entry: AnalyzerEntry
  readonly backend: AnalyzerBackend
}

export interface ChainOptions {
  readonly cooldownMs: number
  readonly maxRetries: number
  readonly log: Logger
  readonly now?: () => number
}

export interface ChainResult<T = Analysis> {
  readonly value: T
  readonly index: number
  readonly label: string
}

interface Health {
  until: number
  lastError?: string
  failures: number
  lastUsedAt?: number
}

export interface ChainStatus {
  readonly index: number
  readonly label: string
  readonly healthy: boolean
  readonly retryAt: number | null
  readonly failures: number
  readonly lastError: string | null
}

/**
 * Runs the analyzer over a configurable chain of models.
 *
 * A failing link is skipped for `cooldownMs`, so a broken provider does not add
 * latency to every message. When every link fails the caller gets `null` and the
 * session continues without memory.
 */
export class AnalyzerChain {
  private readonly health = new Map<number, Health>()
  private readonly now: () => number

  constructor(
    private readonly entries: readonly ChainEntry[],
    private readonly options: ChainOptions,
  ) {
    this.now = options.now ?? (() => Date.now())
  }

  status(): ChainStatus[] {
    return this.entries.map((entry, index) => {
      const health = this.health.get(index)
      return {
        index,
        label: entry.backend.label,
        healthy: !health || health.until <= this.now(),
        retryAt: health && health.until > this.now() ? health.until : null,
        failures: health?.failures ?? 0,
        lastError: health?.lastError ?? null,
      }
    })
  }

  async analyze(request: { system: string; user: string; combined: string }): Promise<ChainResult<Analysis> | null> {
    return this.run(request, parseAnalysis)
  }


  /**
   * Runs the chain with a custom response parser. The analyzer prompt and schema are
   * caller-defined, so the same chain powers memory analysis and session indexing.
   */
  async run<T>(
    request: { system: string; user: string; combined: string },
    parse: (text: string) => T | null,
  ): Promise<ChainResult<T> | null> {
    const timestamp = this.now()

    for (const [index, item] of this.entries.entries()) {
      const health = this.health.get(index)
      if (health && health.until > timestamp) {
        this.options.log.debug("skipping analyzer in cooldown", { label: item.backend.label, retryAt: health.until })
        continue
      }

      for (let attempt = 0; attempt <= this.options.maxRetries; attempt++) {
        try {
          const text = await item.backend.complete(request)
          const value = parse(text)
          if (value === null) throw new Error("invalid JSON in analyzer response")
          this.health.set(index, { until: 0, failures: 0, lastUsedAt: this.now() })
          this.options.log.debug("analyzer succeeded", { label: item.backend.label, attempt })
          return { value, index, label: item.backend.label }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          const failures = (this.health.get(index)?.failures ?? 0) + 1
          this.health.set(index, {
            until: attempt >= this.options.maxRetries ? this.now() + this.options.cooldownMs : 0,
            failures,
            lastError: message.slice(0, 300),
          })
          this.options.log.warn("analyzer attempt failed", {
            label: item.backend.label,
            attempt: attempt + 1,
            error: message.slice(0, 300),
          })
        }
      }
    }

    this.options.log.warn("no analyzer link available; continuing without memory")
    return null
  }
}
