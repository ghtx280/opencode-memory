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
