import { createHash } from "node:crypto"

/** Normalizes text for hashing and duplicate detection. */
export function normalizeContent(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^[\s"«»„“”'`.,;:!?()[\]{}—–-]+/, "")
    .replace(/[\s"«»„“”'`.,;:!?()[\]{}—–-]+$/, "")
    .trim()
}

export function contentHash(value: string): string {
  return createHash("sha256").update(normalizeContent(value)).digest("hex")
}

/** Normalizes a topic key such as "database" or "preferred package manager". */
export function normalizeKey(value: string): string {
  return normalizeContent(value).replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 80)
}

export function tokenize(value: string): string[] {
  const matches = value.toLowerCase().match(/[\p{L}\p{N}_]+/gu)
  return matches ? [...new Set(matches)].filter((token) => token.length > 1) : []
}

/**
 * Builds a safe FTS5 query from free text.
 * Every token becomes a quoted prefix term; tokens are OR-ed so partial matches still rank.
 */
export function buildFtsQuery(value: string): string | null {
  const tokens = tokenize(value).slice(0, 24)
  if (tokens.length === 0) return null
  return tokens.map((token) => `"${token.replaceAll('"', '""')}"*`).join(" OR ")
}

export function likePattern(value: string): string {
  const escaped = value.replace(/[\\%_]/g, (match) => `\\${match}`)
  return `%${escaped}%`
}

/**
 * Jaccard similarity of two texts over their token sets.
 * Used to catch near-duplicates that are not byte-identical.
 */
export function similarity(left: string, right: string): number {
  const a = new Set(tokenize(left))
  const b = new Set(tokenize(right))
  if (a.size === 0 || b.size === 0) return 0
  let intersection = 0
  for (const token of a) if (b.has(token)) intersection++
  const union = a.size + b.size - intersection
  return union === 0 ? 0 : intersection / union
}

/** Rough token estimate used for the context budget. */
export function estimateTokens(value: string): number {
  return Math.ceil(value.length / 4)
}
