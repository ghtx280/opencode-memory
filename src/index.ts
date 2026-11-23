import { Plugin } from "@opencode/plugin"
import { appendFileSync, mkdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { createBackend } from "./analyzer/backends"
import { AnalyzerChain, type ChainEntry } from "./analyzer/chain"
import { runMemoryCommand } from "./commands/memory"
import { loadConfig } from "./config"
import { buildMemoryBlock } from "./context/builder"
import { expandHome, openMemoryDatabase, type MemoryDatabase } from "./db/database"
import { Indexer } from "./indexing/indexer"
import { KnowledgeStore } from "./indexing/knowledge"
import { createLogger } from "./logging"
import { MemoryStore } from "./memory/store"
import { messageText, toIndexableMessages } from "./messages"
import { WriteQueue } from "./queue/writer"
import { MemoryService } from "./service"
import { buildMemorySkill } from "./skill"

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
    const logFile = config.logging.file
    const log = createLogger({
      level: config.logging.level,
      ...(logFile
        ? {
            write: (level: string, line: string) => {
              try {
                mkdirSync(dirname(logFile), { recursive: true })
                appendFileSync(logFile, `${new Date().toISOString()} ${level} ${line}\n`)
              } catch {
                // Logging must never break the plugin.
              }
            },
          }
        : {}),
    })
    const projectId = ctx.location.project.id

    if (!config.enabled) {
      log.info("plugin disabled by configuration")
      return
    }

    let database: MemoryDatabase | undefined
    let store: MemoryStore | undefined
    let queue: WriteQueue | undefined
    let knowledge: KnowledgeStore | undefined
    let indexer: Indexer | undefined
    let service: MemoryService | undefined
    let setupError: string | undefined

    try {
      database = await openMemoryDatabase(config.database.path, log)
      store = new MemoryStore(database, log, undefined, {
        dedupeThreshold: config.quality.dedupeThreshold,
        keepHistory: config.quality.keepHistory,
      })
      queue = new WriteQueue(database, store, log)
      knowledge = new KnowledgeStore(database, log)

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

      const originals = new Map<string, { at: number; messages: readonly unknown[] }>()
      const readOriginal = async (sessionId: string, messageId: string): Promise<string | null> => {
        const cached = originals.get(sessionId)
        const now = Date.now()
        const messages =
          cached && now - cached.at < 30_000 ? cached.messages : await ctx.session.context({ sessionID: sessionId })
        originals.set(sessionId, { at: now, messages })
        if (originals.size > 20) {
          const oldest = originals.keys().next()
          if (!oldest.done) originals.delete(oldest.value)
        }
        const message = messages.find((entry) => (entry as { id?: string }).id === messageId)
        return message ? messageText(message) : null
      }

      indexer = new Indexer({
        knowledge,
        chain,
        config,
        log,
        readSession: async (sessionID) => {
          const info = await ctx.session.get({ sessionID })
          const messages = await ctx.session.context({ sessionID })
          return {
            sessionId: sessionID,
            projectId: info.projectID,
            title: info.title ?? null,
            parentId: info.parentID ?? null,
            forkOf: info.fork?.sessionID ?? null,
            agent: info.agent ?? null,
            model: info.model ? `${info.model.providerID}/${info.model.id}` : null,
            messages: toIndexableMessages(messages),
          }
        },
      })

      service = new MemoryService({ store, chain, queue, knowledge, config, log, projectId, readOriginal })

      // Recover writes that were queued before a restart.
      queue.kick()

      if (config.quality.autoPrune) {
        void store
          .prune({
            olderThanDays: config.quality.pruneAfterDays,
            maxImportance: config.quality.pruneMaxImportance,
            projectId,
          })
          .then((removed) => {
            if (removed.length > 0) log.info("pruned stale memories", { count: removed.length })
          })
          .catch((error) => log.warn("automatic prune failed", { error: String(error) }))
      }
    } catch (error) {
      setupError = error instanceof Error ? error.message : String(error)
      log.error("failed to initialise memory", { error: setupError })
    }

    if (!store || !service || !queue || !knowledge || !indexer) {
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
    const activeKnowledge = knowledge
    const activeIndexer = indexer

    const reindex = async (target: string | "all"): Promise<string> => {
      if (target !== "all") {
        if (config.privacy.excludedSessions.includes(target)) {
          return `Session ${target} is excluded from memory; not reindexed.`
        }
        const stats = await activeIndexer.indexSession(target, { force: true })
        return `Reindexed ${target}: ${stats.indexed} messages, ${stats.chunks} fragments, ${stats.topics} topics${
          stats.failed > 0 ? `, ${stats.failed} batches used local summaries` : ""
        }.`
      }
      const page = await ctx.session.list({ directory: ctx.location.directory, limit: 50 })
      let sessions = 0
      let messages = 0
      for (const session of page.data) {
        if (config.privacy.excludedSessions.includes(session.id)) continue
        const stats = await activeIndexer.indexSession(session.id, { force: true })
        if (stats.indexed > 0) sessions++
        messages += stats.indexed
      }
      return `Reindexed ${sessions} sessions (${messages} messages).`
    }

    await ctx.command.transform((editor) => {
      editor.add({
        name: "memory",
        description: "Long-term memory: search, list, stats, inspect, delete",
        execute: async ({ sessionID, prompt }) => {
          const text = await runMemoryCommand(prompt.text, {
            store: activeStore,
            config,
            projectId,
            databasePath: expandHome(config.database.path),
            diagnostics: () => activeService.diagnostics(),
            knowledge: activeKnowledge,
            sessionId: sessionID,
            reindex,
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

    try {
      await ctx.skill.transform((editor) => {
        editor.add(buildMemorySkill(join(ctx.location.directory, ".opencode", "skills", "memory", "SKILL.md")))
      })
      log.info("memory skill registered")
      try {
        const skills = await ctx.skill.list()
        log.debug("skills listed", {
          total: skills.data.length,
          memory: skills.data.some((skill) => skill.id === "memory"),
        })
      } catch {
        // Listing is only diagnostic.
      }
    } catch (error) {
      log.warn("failed to register the memory skill", { error: error instanceof Error ? error.message : String(error) })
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

    await ctx.session.hook("experimental.idle", (event) => {
      if (!config.indexing.enabled) return
      void activeIndexer.indexSession(event.sessionID).catch((error) => {
        log.warn("background indexing failed", { error: error instanceof Error ? error.message : String(error) })
      })
    })

    log.info("memory ready", {
      database: expandHome(config.database.path),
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
