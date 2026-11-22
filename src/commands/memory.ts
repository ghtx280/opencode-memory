import { GLOBAL_CATEGORIES, PROJECT_CATEGORIES, type Category, type MemoryConfig } from "../config"
import type { MemoryStore } from "../memory/store"
import type { MemoryFilter, MemoryRecord, Scope } from "../memory/types"
import type { KnowledgeStore } from "../indexing/knowledge"

export interface MemoryCommandDeps {
  readonly store: MemoryStore
  readonly config: MemoryConfig
  readonly projectId: string | null
  readonly databasePath: string
  readonly diagnostics?: () => ServiceDiagnosticsLike
  readonly knowledge?: KnowledgeStore
  readonly sessionId?: string
  readonly reindex?: (target: string | "all") => Promise<string>
}

/** Structural type so the command layer does not import the service. */
export interface ServiceDiagnosticsLike {
  readonly analyzer: readonly {
    readonly label: string
    readonly healthy: boolean
    readonly retryAt: number | null
    readonly failures: number
    readonly lastError: string | null
  }[]
  readonly queued: number
  readonly lastAnalysisAt: number | null
  readonly lastAnalysisError: string | null
}

interface ParsedCommand {
  readonly name: string
  readonly args: string[]
  readonly flags: Record<string, string>
}

const HELP = [
  "Memory commands:",
  "  /memory                     overview and quick stats",
  "  /memory search <query>      search global and project memory",
  "  /memory list                list memories (--scope, --category, --limit)",
  "  /memory stats               counters by scope, status and category",
  "  /memory inspect <id>        memory details, source and change history",
  "  /memory add <text>          store a memory (--scope, --category, --importance, --key)",
  "  /memory edit <id> <text>    replace a memory's content",
  "  /memory delete <id>         soft-delete a memory",
  "  /memory forget <query>      delete every memory matching a query",
  "  /memory analyzer            model chain and its health",
  "  /memory sessions            indexed sessions (L1)",
  "  /memory topics <query>      decisions and facts from earlier sessions (L2)",
  "  /memory reindex [id|all]    re-index the current session or the whole project",
  "  /memory privacy             what leaves this machine",
].join("\n")

const FLAG_NAMES = new Set(["scope", "category", "limit", "importance", "key", "status"])

export function parseCommand(text: string): ParsedCommand {
  const tokens = text.trim().split(/\s+/).filter((token) => token !== "")
  const args: string[] = []
  const flags: Record<string, string> = {}
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index] ?? ""
    if (token.startsWith("--")) {
      const [rawName, inline] = token.slice(2).split("=", 2)
      const name = (rawName ?? "").toLowerCase()
      if (!FLAG_NAMES.has(name)) continue
      if (inline !== undefined) {
        flags[name] = inline
        continue
      }
      const next = tokens[index + 1]
      if (next !== undefined && !next.startsWith("--")) {
        flags[name] = next
        index++
      }
      continue
    }
    args.push(token)
  }
  const name = (args.shift() ?? "help").toLowerCase()
  return { name, args, flags }
}


function formatDiagnostics(deps: MemoryCommandDeps): string[] {
  const diagnostics = deps.diagnostics?.()
  if (!diagnostics) return []
  const lines = ["", `Analyzer (${diagnostics.analyzer.length} links, queued writes: ${diagnostics.queued}):`]
  for (const link of diagnostics.analyzer) {
    const state = link.healthy
      ? "ok"
      : `cooldown${link.retryAt ? ` until ${new Date(link.retryAt).toISOString().slice(11, 19)}` : ""}`
    const error = link.lastError ? ` — ${link.lastError}` : ""
    lines.push(`  ${state}  ${link.label}${error}`)
  }
  if (diagnostics.lastAnalysisAt) {
    lines.push(`  last analysis: ${new Date(diagnostics.lastAnalysisAt).toISOString()}`)
  }
  return lines
}

function formatDate(value: number | null): string {
  if (!value) return "-"
  return new Date(value).toISOString().slice(0, 10)
}

function formatMemory(record: MemoryRecord, index?: number): string {
  const prefix = index === undefined ? `#${record.id}` : `${index + 1}. #${record.id}`
  const scope = record.scope === "global" ? "global" : "project"
  const source = record.sourceSessionId
    ? ` src=${record.sourceSessionId.slice(0, 12)}${record.sourceMessageId ? `/${record.sourceMessageId.slice(0, 12)}` : ""}`
    : ""
  const flag = record.status === "conflicted" ? " [conflict]" : ""
  return `${prefix} [${scope}/${record.category}] ★${record.importance}${flag} ${record.content}${source}`
}

function parseScope(value: string | undefined, fallback: Scope | "both"): Scope | "both" {
  if (value === "global" || value === "project" || value === "both") return value
  return fallback
}

function parseCategory(value: string | undefined, scope: Scope): Category | undefined {
  if (!value) return undefined
  const allowed: readonly string[] = scope === "global" ? GLOBAL_CATEGORIES : PROJECT_CATEGORIES
  return (allowed as readonly string[]).includes(value) ? (value as Category) : undefined
}

function parseLimit(value: string | undefined, fallback: number): number {
  if (!value) return fallback
  const parsed = Number.parseInt(value, 10)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.min(parsed, 100)
}

function parseImportance(value: string | undefined): number | undefined {
  if (!value) return undefined
  const parsed = Number.parseInt(value, 10)
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 5) return undefined
  return parsed
}

export async function runMemoryCommand(text: string, deps: MemoryCommandDeps): Promise<string> {
  const command = parseCommand(text)
  const { store, config, projectId } = deps
  // Manual `/memory add` defaults to global: user facts are visible in every project.
  // Project facts are explicit: `--scope project`.
  const fallbackScope: Scope = "global"

  if (text.trim() === "") {
    const stats = store.stats(projectId)
    return [
      `Memories: ${stats.active} active · ${stats.conflicted} conflicted · ${stats.superseded} superseded`,
      `  global ${stats.global} · project ${stats.project}`,
      `  database: ${deps.databasePath}`,
      `  analyzer chain: ${config.analyzer.chain.length} entries`,
      ...formatDiagnostics(deps),
      "",
      HELP,
    ].join("\n")
  }

  try {
    switch (command.name) {
      case "help":
        return HELP

      case "search": {
        const query = command.args.join(" ").trim()
        if (query === "") return "Usage: /memory search <query>"
        const scope = parseScope(command.flags.scope, "both" as never)
        const filter: MemoryFilter = {
          scope,
          projectId: scope === "global" ? null : projectId,
          limit: parseLimit(command.flags.limit, config.context.maxResults),
        }
        const hits = store.search(query, filter)
        if (hits.length === 0) return `No memories match "${query}".`
        return [`Found ${hits.length} memories:`, ...hits.map((hit, index) => formatMemory(hit, index))].join("\n")
      }

      case "list": {
        const scope = parseScope(command.flags.scope, "both" as never)
        const category = parseCategory(command.flags.category, scope === "global" ? "global" : "project")
        const filter: MemoryFilter = {
          scope,
          projectId: scope === "global" ? null : projectId,
          ...(category ? { categories: [category] } : {}),
          limit: parseLimit(command.flags.limit, 20),
        }
        const records = store.list(filter)
        if (records.length === 0) return "No memories stored yet."
        return [`${records.length} memories:`, ...records.map((record, index) => formatMemory(record, index))].join("\n")
      }

      case "stats": {
        const stats = store.stats(projectId)
        const indexStats = deps.knowledge && projectId ? deps.knowledge.stats(projectId) : undefined
        const categories = Object.entries(stats.byCategory)
          .sort((a, b) => b[1] - a[1])
          .map(([name, count]) => `${name}: ${count}`)
          .join(", ")
        return [
          `Memories: ${stats.total} total`,
          `  active ${stats.active} · conflicted ${stats.conflicted} · superseded ${stats.superseded} · deleted ${stats.deleted}`,
          `  global ${stats.global} · project ${stats.project}`,
          `  by category: ${categories || "-"}`,
          `  oldest ${formatDate(stats.oldest)} · newest ${formatDate(stats.newest)}`,
          `  database: ${deps.databasePath}`,
          ...(indexStats
            ? [
                `  index: ${indexStats.sessions} sessions · ${indexStats.topics} topics · ${indexStats.chunks} fragments · ${indexStats.indexedMessages} messages`,
              ]
            : []),
          ...formatDiagnostics(deps),
        ].join("\n")
      }

      case "inspect": {
        const id = Number.parseInt(command.args[0] ?? "", 10)
        if (!Number.isFinite(id)) return "Usage: /memory inspect <id>"
        const record = store.get(id)
        if (!record) return `Memory #${id} not found.`
        const history = store.history(id)
        return [
          formatMemory(record),
          `status: ${record.status} · confidence: ${record.confidence.toFixed(2)} · used: ${record.useCount}`,
          `key: ${record.key ?? "-"}`,
          `created: ${new Date(record.createdAt).toISOString()} · updated: ${new Date(record.updatedAt).toISOString()}`,
          `source: ${record.sourceType}${record.sourceSessionId ? ` · session ${record.sourceSessionId}` : ""}${
            record.sourceMessageId ? ` · message ${record.sourceMessageId}` : ""
          }`,
          `history: ${history.map((entry) => `${entry.action}@${formatDate(entry.createdAt)}`).join(", ") || "-"}`,
        ].join("\n")
      }

      case "delete": {
        const id = Number.parseInt(command.args[0] ?? "", 10)
        if (!Number.isFinite(id)) return "Usage: /memory delete <id>"
        const removed = await store.remove(id, "manual delete")
        return removed ? `Memory #${id} deleted.` : `Memory #${id} not found or already deleted.`
      }

      case "forget": {
        const query = command.args.join(" ").trim()
        if (query === "") return "Usage: /memory forget <query>"
        const removed = await store.forget(query, { projectId, limit: 50 })
        return removed.length > 0 ? `Deleted ${removed.length} memories: ${removed.map((id) => `#${id}`).join(", ")}` : "Nothing matched."
      }

      case "add": {
        const content = command.args.join(" ").trim()
        if (content === "") return "Usage: /memory add <text> [--scope global|project] [--category ...] [--importance 1-5]"
        const requested = parseScope(command.flags.scope, fallbackScope)
        const scope: Scope = requested === "project" ? "project" : "global"
        const category = parseCategory(command.flags.category, scope) ?? "other"
        const importance = parseImportance(command.flags.importance) ?? 3
        const result = await store.add({
          scope,
          projectId: scope === "global" ? null : projectId,
          category,
          content,
          importance,
          source: { type: "manual" },
          ...(command.flags.key ? { key: command.flags.key } : {}),
        })
        return `${result.outcome}: #${result.record.id} [${result.record.scope}/${result.record.category}] ${result.record.content}`
      }

      case "edit": {
        const id = Number.parseInt(command.args[0] ?? "", 10)
        const content = command.args.slice(1).join(" ").trim()
        if (!Number.isFinite(id) || content === "") return "Usage: /memory edit <id> <new text>"
        const result = await store.update(id, { content }, "manual edit")
        return result.ok ? `Memory #${id} updated.` : `Cannot update #${id}: ${result.reason}`
      }

      case "analyzer":
        return [
          `Analyzer chain (${config.analyzer.chain.length}):`,
          ...config.analyzer.chain.map((entry, index) =>
            entry.backend === "opencode"
              ? `  ${index + 1}. opencode ${entry.provider}/${entry.model}`
              : `  ${index + 1}. http ${entry.model} @ ${entry.baseUrl}`,
          ),
          ...formatDiagnostics(deps),
        ].join("\n")

      case "sessions": {
        if (!deps.knowledge || !projectId) return "Session index is unavailable."
        const limit = parseLimit(command.flags.limit, 10)
        const sessions = deps.knowledge.listSessions(projectId, limit)
        if (sessions.length === 0) return "No indexed sessions yet. They are indexed after a session goes idle."
        return [
          `${sessions.length} indexed sessions:`,
          ...sessions.map((session) => {
            const title = session.title ?? "untitled"
            const summary = session.summary ? ` — ${session.summary.slice(0, 140)}` : ""
            return `- ${session.sessionId} [${formatDate(session.updatedAt ?? session.createdAt)}] ${title}${summary}`
          }),
        ].join("\n")
      }

      case "topics": {
        if (!deps.knowledge || !projectId) return "Knowledge index is unavailable."
        const query = command.args.join(" ").trim()
        if (query === "") return "Usage: /memory topics <query>"
        const topics = deps.knowledge.searchTopics(query, projectId, parseLimit(command.flags.limit, 10))
        if (topics.length === 0) return `No indexed topics match "${query}".`
        return [
          `${topics.length} topics:`,
          ...topics.map((topic) => {
            const source = topic.sessionId
              ? ` [source: ${topic.sessionId}${topic.sourceMessageId ? `/${topic.sourceMessageId}` : ""}]`
              : ""
            const reason = topic.rationale ? ` — ${topic.rationale}` : ""
            return `- (${topic.kind}) ${topic.title}${reason}${source}`
          }),
        ].join("\n")
      }

      case "reindex": {
        if (!deps.reindex) return "Reindexing is unavailable."
        const target = command.args[0] ?? deps.sessionId ?? "all"
        return deps.reindex(target === "all" ? "all" : target)
      }

      case "privacy":
        return [
          "External analysis (only when the analyzer runs):",
          "  - the last user message, trimmed and redacted locally",
          "  - topic keys of stored memories (never their full text)",
          "  - session fragments while indexing, trimmed and redacted",
          "Never sent: full histories, tool output, files, the database, API keys.",
          `redaction: ${config.privacy.redact ? "on" : "off"} · excluded sessions: ${
            config.privacy.excludedSessions.length || "none"
          }`,
          `analyzer chain: ${config.analyzer.chain.map((entry) =>
            entry.backend === "opencode" ? `${entry.provider}/${entry.model}` : `${entry.model} @ ${entry.baseUrl}`,
          ).join(" -> ")}`,
        ].join("\n")

      default:
        return `Unknown subcommand "${command.name}".\n\n${HELP}`
    }
  } catch (error) {
    return `Memory command failed: ${error instanceof Error ? error.message : String(error)}`
  }
}
