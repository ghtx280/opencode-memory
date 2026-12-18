import { appendFileSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs"
import { basename, dirname, extname, join, sep } from "node:path"
import type { LogLevel } from "./config"

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  silent: 0,
  error: 1,
  warn: 2,
  info: 3,
  debug: 4,
}

const SECRET_PATTERNS: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{8,}\b/g, // OpenAI / OpenRouter style keys
  /\bsk-or-v1-[A-Za-z0-9_-]+\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{16,}\b/g, // GitHub tokens
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, // Slack tokens
  /\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/gi,
  /\b[A-Fa-f0-9]{64,}\b/g, // long hex blobs (sha256 hashes, tokens)
]

const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g

export function redactText(value: string): string {
  let result = value
  for (const pattern of SECRET_PATTERNS) result = result.replace(pattern, "[redacted]")
  result = result.replace(EMAIL_PATTERN, "[email]")
  return result
}

function redactValue(value: unknown, depth: number): unknown {
  if (depth > 4) return "[deep]"
  if (typeof value === "string") return redactText(value)
  if (Array.isArray(value)) return value.map((item) => redactValue(item, depth + 1))
  if (value && typeof value === "object") {
    const result: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) {
      result[key] = /key|token|secret|password|authorization/i.test(key) ? "[redacted]" : redactValue(item, depth + 1)
    }
    return result
  }
  return value
}

export interface Logger {
  error(message: string, meta?: unknown): void
  warn(message: string, meta?: unknown): void
  info(message: string, meta?: unknown): void
  debug(message: string, meta?: unknown): void
}

export interface LoggerOptions {
  readonly level: LogLevel
  readonly write?: (level: Exclude<LogLevel, "silent">, line: string) => void
}

export function createLogger(options: LoggerOptions): Logger {
  const threshold = LEVEL_WEIGHT[options.level]
  const write =
    options.write ??
    ((level: Exclude<LogLevel, "silent">, line: string) => {
      if (level === "error" || level === "warn") console.error(line)
      else console.log(line)
    })

  const emit = (level: Exclude<LogLevel, "silent">, message: string, meta?: unknown) => {
    if (LEVEL_WEIGHT[level] > threshold) return
    const safeMessage = redactText(message)
    if (meta === undefined) {
      write(level, `[opencode-memory] ${level}: ${safeMessage}`)
      return
    }
    let serialized: string
    try {
      serialized = JSON.stringify(redactValue(meta, 0))
    } catch {
      serialized = "[unserializable]"
    }
    write(level, `[opencode-memory] ${level}: ${safeMessage} ${serialized}`)
  }

  return {
    error: (message, meta) => emit("error", message, meta),
    warn: (message, meta) => emit("warn", message, meta),
    info: (message, meta) => emit("info", message, meta),
    debug: (message, meta) => emit("debug", message, meta),
  }
}

export function silentLogger(): Logger {
  return { error: () => {}, warn: () => {}, info: () => {}, debug: () => {} }
}

export interface FileLogOptions {
  /** Log file path, or a directory to keep daily files in. */
  readonly file: string
  /** Add a `YYYY-MM-DD` suffix and clean up old files. Default true. */
  readonly daily?: boolean
  /** Delete daily files older than this many days. 0 keeps them forever. Default 14. */
  readonly keepDays?: number
  /** Stop appending to one file after this many bytes. 0 disables the cap. Default 5 MiB. */
  readonly maxFileBytes?: number
  /** Injectable clock for tests. */
  readonly now?: () => Date
}

interface WriterState {
  readonly day: string
  readonly path: string
  readonly directory: string
  readonly prefix: string
  readonly extension: string
  bytes: number
  capped: boolean
}

const DEFAULT_KEEP_DAYS = 14
const DEFAULT_MAX_FILE_BYTES = 5 * 1024 * 1024

/** Local calendar day, so a file rolls over at local midnight rather than at UTC. */
export function logDay(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function resolveTarget(base: string, day: string, daily: boolean): { path: string; directory: string; prefix: string; extension: string } {
  if (!daily) {
    return { path: base, directory: dirname(base), prefix: basename(base), extension: extname(base) }
  }
  const isDirectory = base.endsWith(sep) || (existsSync(base) && statSync(base).isDirectory())
  if (isDirectory) {
    return { path: join(base, `memory-${day}.log`), directory: base, prefix: "memory", extension: ".log" }
  }
  const extension = extname(base) || ".log"
  const stem = extension === extname(base) ? base.slice(0, base.length - extname(base).length) : base
  return { path: `${stem}-${day}${extension}`, directory: dirname(base), prefix: basename(stem), extension }
}

function removeOldFiles(state: WriterState, day: string, keepDays: number): void {
  if (keepDays <= 0) return
  const cutoff = new Date(`${day}T00:00:00`)
  cutoff.setDate(cutoff.getDate() - keepDays)
  const cutoffDay = logDay(cutoff)
  if (Number.isNaN(cutoff.getTime())) return
  const pattern = new RegExp(`^${escapeRegExp(state.prefix)}-(\\d{4}-\\d{2}-\\d{2})${escapeRegExp(state.extension)}$`)
  let names: string[]
  try {
    names = readdirSync(state.directory)
  } catch {
    return
  }
  for (const name of names) {
    const match = pattern.exec(name)
    if (!match) continue
    const fileDay = match[1]
    if (!fileDay || fileDay >= cutoffDay) continue
    try {
      unlinkSync(join(state.directory, name))
    } catch {
      // A file we cannot remove must not break logging.
    }
  }
}

function openState(base: string, day: string, daily: boolean, keepDays: number): WriterState {
  const target = resolveTarget(base, day, daily)
  try {
    mkdirSync(target.directory, { recursive: true })
  } catch {
    // Writing will fail on its own if the directory is unusable.
  }
  const state: WriterState = { day, ...target, bytes: 0, capped: false }
  removeOldFiles(state, day, keepDays)
  try {
    state.bytes = statSync(state.path).size
  } catch {
    state.bytes = 0
  }
  return state
}

/**
 * Appends logger lines to one file per day, keeps only the last `keepDays` files and
 * stops writing once a file reaches `maxFileBytes`. Cheap enough for a few lines per
 * turn and bounded on disk, so it cannot grow without limit.
 */
export function createFileWriter(options: FileLogOptions): (level: Exclude<LogLevel, "silent">, line: string) => void {
  const daily = options.daily ?? true
  const keepDays = options.keepDays ?? DEFAULT_KEEP_DAYS
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
  const now = options.now ?? (() => new Date())
  let state: WriterState | undefined

  return (level, line) => {
    const timestamp = now()
    const day = logDay(timestamp)
    if (!state || state.day !== day) state = openState(options.file, day, daily, keepDays)

    // `line` already carries the level and the plugin prefix.
    const text = `${timestamp.toISOString()} ${line}\n`
    const size = Buffer.byteLength(text)
    if (maxFileBytes > 0 && state.bytes + size > maxFileBytes) {
      if (!state.capped) {
        state.capped = true
        try {
          appendFileSync(
            state.path,
            `${timestamp.toISOString()} warn [opencode-memory] log size cap reached (${maxFileBytes} bytes); skipping further lines until the next day\n`,
          )
        } catch {
          // Logging must never break the plugin.
        }
      }
      return
    }
    try {
      appendFileSync(state.path, text)
      state.bytes += size
    } catch {
      // Logging must never break the plugin.
    }
  }
}
