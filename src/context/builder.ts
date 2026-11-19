import { estimateTokens } from "../memory/normalize"
import type { MemoryRecord, SearchHit } from "../memory/types"

export function formatHit(hit: SearchHit | MemoryRecord): string {
  const scope = hit.scope === "global" ? "global" : "project"
  const source = hit.sourceSessionId
    ? ` [source: ${hit.sourceSessionId}${hit.sourceMessageId ? `/${hit.sourceMessageId}` : ""}]`
    : ""
  return `- (${scope}/${hit.category}) ${hit.content}${source}`
}

/**
 * Builds the compact block injected into the model request.
 * Stops adding lines as soon as the token budget is exhausted.
 */
export function buildMemoryBlock(hits: readonly SearchHit[], budgetTokens: number): string | null {
  if (hits.length === 0) return null
  const global = hits.filter((hit) => hit.scope === "global")
  const project = hits.filter((hit) => hit.scope === "project")
  const lines: string[] = []
  let used = 0

  const push = (line: string): boolean => {
    const cost = estimateTokens(line) + 1
    if (used + cost > budgetTokens) return false
    lines.push(line)
    used += cost
    return true
  }

  if (global.length > 0) {
    if (!push("Global memory (about the user, applies to every project):")) return null
    for (const hit of global) if (!push(formatHit(hit))) break
  }
  if (project.length > 0) {
    if (!push("Project memory (this project only):")) return null
    for (const hit of project) if (!push(formatHit(hit))) break
  }
  if (lines.length === 0) return null
  return `<memory>\n${lines.join("\n")}\n</memory>`
}
