import { Plugin } from "@opencode/plugin"
import { runMemoryCommand } from "./commands/memory"
import { loadConfig } from "./config"
import { openMemoryDatabase, type MemoryDatabase } from "./db/database"
import { createLogger, type Logger } from "./logging"
import { MemoryStore } from "./memory/store"
import { estimateTokens } from "./memory/normalize"
import type { MemoryRecord, SearchHit } from "./memory/types"

interface ToolInput {
  readonly query: string
  readonly scope?: "global" | "project" | "both"
  readonly limit?: number
}

function textOf(message: unknown): string {
  if (!message || typeof message !== "object") return ""
  const record = message as { role?: string; content?: unknown }
  if (typeof record.content === "string") return record.content
  if (!Array.isArray(record.content)) return ""
  return record.content
    .map((part) => {
      if (!part || typeof part !== "object") return ""
      const value = part as { type?: string; text?: unknown }
      return value.type === "text" && typeof value.text === "string" ? value.text : ""
    })
    .filter((value) => value !== "")
    .join(" ")
    .trim()
}

function lastUserMessage(messages: readonly unknown[]): { id?: string; text: string } | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (!message || typeof message !== "object") continue
    if ((message as { role?: string }).role !== "user") continue
    return { id: (message as { id?: string }).id, text: textOf(message) }
  }
  return undefined
}

function formatHit(hit: SearchHit | MemoryRecord): string {
  const scope = hit.scope === "global" ? "global" : "project"
  const source = hit.sourceSessionId
    ? ` [source: ${hit.sourceSessionId}${hit.sourceMessageId ? `/${hit.sourceMessageId}` : ""}]`
    : ""
  return `- (${scope}/${hit.category}) ${hit.content}${source}`
}

/**
 * Builds the compact memory block that is injected into the model request.
 * Results are grouped by scope and trimmed to the configured token budget.
 */
function buildMemoryBlock(hits: readonly SearchHit[], budgetTokens: number): string | null {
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

export default Plugin.define({
  id: "opencode-memory",
  async setup(ctx) {
    const bootLog = createLogger({ level: "warn" })
    const config = loadConfig(ctx.options as Record<string, unknown>, (message) => bootLog.warn(message))
    const log = createLogger({ level: config.logging.level })
    const projectId = ctx.location.project.id

    if (!config.enabled) {
      log.info("plugin disabled by configuration")
      return
    }

    let database: MemoryDatabase | undefined
    let store: MemoryStore | undefined
    let setupError: string | undefined

    try {
      database = await openMemoryDatabase(config.database.path, log)
      store = new MemoryStore(database, log)
    } catch (error) {
      setupError = error instanceof Error ? error.message : String(error)
      log.error("failed to open the memory database", { error: setupError })
    }

    const injected = new Map<string, string>()

    const remember = (sessionID: string, messageID: string | undefined) => {
      if (messageID) injected.set(sessionID, messageID)
    }

    const isExcludedSession = (sessionID: string) => config.privacy.excludedSessions.includes(sessionID)

    if (store) {
      const activeStore = store

      await ctx.command.transform((editor) => {
        editor.add({
          name: "memory",
          description: "Long-term memory: search, list, stats, inspect, delete",
          execute: async ({ sessionID, prompt }) => {
            const text = await runMemoryCommand(prompt.text, {
              store: activeStore,
              config,
              projectId,
              databasePath: config.database.path,
            })
            await ctx.session.synthetic({ sessionID, text })
          },
        })
      })

      if (config.ui.recallStep === "tool") {
        await ctx.tool.transform((editor) => {
          editor.namespace({
            name: "memory",
            description: "Long-term memory kept by the opencode-memory plugin",
          })
          editor.add({
            name: "search",
            description:
              "Search long-term memory: user facts, project decisions and earlier discussions. Use it when the user refers to something agreed earlier or asks what you remember.",
            input: {
              type: "object",
              properties: {
                query: { type: "string", description: "What to look for" },
                scope: { type: "string", enum: ["global", "project", "both"] },
                limit: { type: "number" },
              },
              required: ["query"],
              additionalProperties: false,
            },
            execute: async (input, context) => {
              const { query, scope, limit } = input as ToolInput
              if (typeof query !== "string" || query.trim() === "") {
                return { content: "Provide a non-empty query." }
              }
              await context.progress({ status: "Згадую…", query })
              const hits = activeStore.search(query, {
                scope: scope ?? "both",
                projectId,
                limit: limit ?? config.context.maxResults,
              })
              if (hits.length === 0) return { content: `No memories match "${query}".` }
              const block = buildMemoryBlock(hits, config.context.budgetTokens) ?? ""
              void activeStore.touch(hits.map((hit) => hit.id)).catch(() => undefined)
              return {
                content: block,
                metadata: { count: hits.length, scopes: [...new Set(hits.map((hit) => hit.scope))] },
              }
            },
          })
        })
      }

      await ctx.session.hook("context", (event) => {
        try {
          if (isExcludedSession(event.sessionID)) return
          const user = lastUserMessage(event.messages as readonly unknown[])
          if (!user || user.text.trim() === "") return
          if (user.id && injected.get(event.sessionID) === user.id) return
          if (user.text.startsWith("/memory")) return

          const hits = activeStore.search(user.text, {
            projectId,
            limit: config.context.maxResults,
          })
          if (hits.length === 0) return

          const block = buildMemoryBlock(hits, config.context.budgetTokens)
          if (!block) return

          event.system.push({ type: "text", text: block })
          remember(event.sessionID, user.id)
          void activeStore.touch(hits.map((hit) => hit.id)).catch(() => undefined)
          log.debug("injected memory", { sessionID: event.sessionID, count: hits.length })
        } catch (error) {
          log.warn("memory injection failed", { error: error instanceof Error ? error.message : String(error) })
        }
      })
    } else {
      await ctx.command.transform((editor) => {
        editor.add({
          name: "memory",
          description: "Long-term memory (unavailable: database error)",
          execute: async ({ sessionID }) => {
            await ctx.session.synthetic({
              sessionID,
              text: `Memory is unavailable: ${setupError ?? "unknown database error"}`,
            })
          },
        })
      })
    }

    return () => {
      try {
        database?.close()
      } catch (error) {
        log.warn("failed to close the memory database", { error: String(error) })
      }
    }
  },
})
