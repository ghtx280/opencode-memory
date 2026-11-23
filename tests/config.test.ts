import { expect, test } from "bun:test"
import { DEFAULT_CHAIN, defaultDatabasePath, loadConfig } from "../src/config"

test("applies defaults for an empty options object", () => {
  const config = loadConfig({})
  expect(config.enabled).toBe(true)
  expect(config.database.path).toBe(defaultDatabasePath())
  expect(config.scopes.global).toBe(true)
  expect(config.scopes.project).toBe(true)
  expect(config.context.budgetTokens).toBe(2_000)
  expect(config.context.maxResults).toBe(8)
  expect(config.analyzer.chain).toEqual(DEFAULT_CHAIN)
  expect(config.quality.autoSave).toBe(true)
  expect(config.logging.level).toBe("info")
})

test("reads a custom analyzer chain and keeps order", () => {
  const config = loadConfig({
    analyzer: {
      chain: [
        { backend: "opencode", provider: "kilo", model: "a:free", timeoutMs: 5_000 },
        { backend: "openai-compatible", baseUrl: "https://example.test/v1", model: "b", structuredOutput: "json_object" },
      ],
    },
  })
  expect(config.analyzer.chain).toHaveLength(2)
  expect(config.analyzer.chain[0]).toEqual({
    backend: "opencode",
    provider: "kilo",
    model: "a:free",
    timeoutMs: 5_000,
  })
  expect(config.analyzer.chain[1]?.backend).toBe("openai-compatible")
})

test("skips invalid chain entries and falls back when everything is invalid", () => {
  const warnings: string[] = []
  const config = loadConfig(
    {
      analyzer: {
        chain: [{ backend: "opencode", provider: "", model: "" }, { backend: "nope" }],
      },
    },
    (message) => warnings.push(message),
  )
  expect(config.analyzer.chain).toEqual(DEFAULT_CHAIN)
  expect(warnings.length).toBeGreaterThan(0)
})

test("never throws on invalid values and reports warnings", () => {
  const warnings: string[] = []
  const config = loadConfig(
    {
      enabled: "yes",
      database: { path: 42 },
      context: { budgetTokens: -1, maxResults: 0 },
      scopes: { global: false },
      logging: { level: "loud" },
    },
    (message) => warnings.push(message),
  )
  expect(config.enabled).toBe(true)
  expect(config.database.path).toBe(defaultDatabasePath())
  expect(config.context.budgetTokens).toBe(2_000)
  expect(config.context.maxResults).toBe(8)
  expect(config.scopes.global).toBe(false)
  expect(config.logging.level).toBe("info")
  expect(warnings.length).toBeGreaterThan(0)
})

test("clamps ui.recallStep to supported values", () => {
  expect(loadConfig({ ui: { recallStep: "off" } }).ui.recallStep).toBe("off")
  expect(loadConfig({ ui: { recallStep: "tool" } }).ui.recallStep).toBe("tool")
  expect(loadConfig({ ui: { recallStep: "bogus" } }).ui.recallStep).toBe("tool")
})

test("forgets replaced facts by default and can keep history explicitly", () => {
  expect(loadConfig({}).quality.keepHistory).toBe(false)
  expect(loadConfig({ quality: { keepHistory: true } }).quality.keepHistory).toBe(true)
  expect(loadConfig({ quality: { keepHistory: "yes" } }).quality.keepHistory).toBe(false)
})
