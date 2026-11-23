import type { MemoryDatabase } from "../db/database"

export interface ForgottenTerm {
  readonly term: string
  readonly createdAt: number
}

/** Terms are matched case-insensitively as substrings of stored text. */
export function normalizeForgottenTerm(term: string): string {
  return term.trim().replace(/\s+/g, " ").toLowerCase()
}

export function addForgottenTerm(db: MemoryDatabase, term: string, now = Date.now()): string | null {
  const normalized = normalizeForgottenTerm(term)
  if (normalized === "") return null
  db.run("INSERT OR REPLACE INTO forgotten_terms (term, created_at) VALUES (?, ?)", normalized, now)
  return normalized
}

export function removeForgottenTerm(db: MemoryDatabase, term: string): boolean {
  const normalized = normalizeForgottenTerm(term)
  const existing = db.get<{ term: string }>("SELECT term FROM forgotten_terms WHERE term = ?", normalized)
  if (!existing) return false
  db.run("DELETE FROM forgotten_terms WHERE term = ?", normalized)
  return true
}

export function listForgottenTerms(db: MemoryDatabase): ForgottenTerm[] {
  return db
    .all<{ term: string; created_at: number }>("SELECT term, created_at FROM forgotten_terms ORDER BY term")
    .map((row) => ({ term: row.term, createdAt: row.created_at }))
}

export function matchesForgotten(text: string, terms: readonly string[]): boolean {
  if (terms.length === 0) return false
  const haystack = text.toLowerCase()
  return terms.some((term) => haystack.includes(term))
}
