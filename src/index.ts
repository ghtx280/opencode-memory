import { Plugin } from "@opencode/plugin"
import { createBackend } from "./analyzer/backends"
import { AnalyzerChain, type ChainEntry } from "./analyzer/chain"
import { runMemoryCommand } from "./commands/memory"
import { loadConfig } from "./config"
import { buildMemoryBlock } from "./context/builder"
import { openMemoryDatabase, type MemoryDatabase } from "./db/database"
import { createLogger } from "./logging"
import { MemoryStore } from "./memory/store"
import { WriteQueue } from "./queue/writer"
import { MemoryService } from "./service"

interface ToolInput {
  readonly query: string
  readonly scope?: "global" | "project" | "both"
  readonly limit?: number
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
    let queue: WriteQueue | undefined
    let service: MemoryService | undefined
    let setupError: string | undefined

    try {
      database = await openMemoryDatabase(config.database.path, log)
      store = new MemoryStore(database, log)
      queue = new WriteQueue(database, store, log)

      const entries: ChainEntry[] = config.analyzer.chain.map((entry) => ({
        entry,
        backend: createBackend(entry, {
          generate: (input) => ctx.experimental.generate.text(input),
          log,
        }),
      }))
      const chain = new AnalyzerChain(entries, {
        cooldownMs: config.analyzer.cooldownMs,
        maxRetries: config.analyzer.maxRetries,
        log,
      })
      service = new MemoryService({ store, chain, queue, config, log, projectId })

      // Recover writes that were queued before a restart.
      queue.kick()
    } catch (error) {
      setupError = error instanceof Error ? error.message : String(error)
      log.error("failed to initialise memory", { error: setupError })
    }

    if (!store || !service || !queue) {
      await ctx.command.transform((editor) => {
        editor.add({
          name: "memory",
          description: "Long-term memory (unavailable: database error)",
          execute: async ({ sessionID }) => {
            await ctx.session.synthetic({
              sessionID,
              text: `Memory is unavailable: ${setupError ?? "unknown error"}`,
            })
          },
        })
      })
      return
    }

    const activeStore = store
    const activeService = service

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
            diagnostics: () => activeService.diagnostics(),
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
            void activeStore.touch(hits.map((hit) => hit.id)).catch(() => undefined)
            const block = buildMemoryBlock(hits, config.context.budgetTokens) ?? ""
            return {
              content: block,
              metadata: { count: hits.length, scopes: [...new Set(hits.map((hit) => hit.scope))] },
            }
          },
        })
      })
    }

    await ctx.session.hook("prompt", (event) => {
      try {
        if (config.privacy.excludedSessions.includes(event.sessionID)) return
        activeService.startAnalysis(event.sessionID, event.messageID, event.prompt.text)
      } catch (error) {
        log.warn("failed to start memory analysis", { error: error instanceof Error ? error.message : String(error) })
      }
    })

    await ctx.session.hook("context", async (event) => {
      try {
        const block = await activeService.buildInjection({
          sessionID: event.sessionID,
          messages: event.messages as readonly unknown[],
        })
        if (block) event.system.push({ type: "text", text: block })
      } catch (error) {
        log.warn("memory injection failed", { error: error instanceof Error ? error.message : String(error) })
      }
    })

    log.info("memory ready", {
      database: config.database.path,
      project: projectId,
      analyzerChain: config.analyzer.chain.length,
    })

    return () => {
      try {
        queue.stop()
      } catch {
        // Cleanup must never throw.
      }
      try {
        database?.close()
      } catch (error) {
        log.warn("failed to close the memory database", { error: String(error) })
      }
    }
  },
})
