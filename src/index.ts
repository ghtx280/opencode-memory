/**
 * Спайк Етапу 1: перевірка ключових механізмів OpenCode V2.
 *
 * Перевіряє:
 *  - завантаження TS-плагіна з локального каталогу;
 *  - SQLite (bun:sqlite у V2-сервері) + FTS5;
 *  - хук `prompt` (нове повідомлення);
 *  - хук `context` (інжект пам'яті в system-контекст);
 *  - хук `experimental.idle` (сигнал для фонової індексації);
 *  - реєстрацію та виклик команди `memory` з TUI.
 *
 * Етап 2 замінить цей файл на повноцінну реалізацію (див. docs/architecture.md).
 */
import { Plugin } from "@opencode/plugin"
import { appendFileSync } from "node:fs"
import { openDatabase } from "./db/sqlite"

const LOG = process.env.SPIKE_LOG ?? "/tmp/opencode/spike.log"

function log(...parts: unknown[]) {
  appendFileSync(LOG, parts.map((part) => (typeof part === "string" ? part : JSON.stringify(part))).join(" ") + "\n")
}

export default Plugin.define({
  id: "memory-spike",
  async setup(ctx) {
    log(
      "setup",
      JSON.stringify({
        runtime: typeof (globalThis as { Bun?: unknown }).Bun !== "undefined" ? "bun" : "node",
        app: ctx.app.version,
        directory: ctx.location.directory,
        project: ctx.location.project.id,
      }),
    )

    const db = await openDatabase(process.env.SPIKE_DB ?? "/tmp/opencode/spike.db")
    db.exec("CREATE TABLE IF NOT EXISTS facts (id INTEGER PRIMARY KEY, content TEXT, created INTEGER)")
    db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS facts_fts USING fts5(content)")
    db.prepare("INSERT INTO facts (content, created) VALUES (?, ?)").run("spike fact: user prefers TypeScript", Date.now())

    await ctx.session.hook("prompt", (event) => {
      log("prompt", JSON.stringify({ sessionID: event.sessionID, messageID: event.messageID, text: event.prompt.text.slice(0, 120) }))
    })

    await ctx.session.hook("context", (event) => {
      const rows = db.prepare("SELECT content FROM facts ORDER BY id DESC LIMIT 1").all() as { content: string }[]
      log(
        "context",
        JSON.stringify({
          sessionID: event.sessionID,
          system: event.system.length,
          messages: event.messages.length,
          lastUserMessageID: (event.messages.findLast((message) => (message as { role?: string }).role === "user") as { id?: string } | undefined)?.id,
        }),
      )
      event.system.push({ type: "text", text: `<memory>\n${rows[0]?.content ?? ""}\n</memory>` })
    })

    await ctx.session.hook("experimental.idle", (event) => {
      log("idle", JSON.stringify({ sessionID: event.sessionID, background: event.background.length }))
    })

    await ctx.command.transform((editor) => {
      editor.add({
        name: "memory",
        description: "spike memory command",
        execute: async ({ sessionID, prompt }) => {
          log("command.memory", JSON.stringify({ sessionID, text: prompt.text }))
          await ctx.session.synthetic({ sessionID, text: "spike command output" })
        },
      })
    })

    log("setup done")
    return () => {
      log("cleanup")
      db.close()
    }
  },
})
