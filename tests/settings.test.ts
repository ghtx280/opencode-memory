import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { loadConfig } from "../src/config"
import { openMemoryDatabase, type MemoryDatabase } from "../src/db/database"
import { silentLogger } from "../src/logging"
import {
  applySettingsPatch,
  clearSettingsOverrides,
  mergeOptions,
  parseSettingsPatch,
  readSettingsOverrides,
  writeSettingsOverrides,
} from "../src/settings"

let directory: string
let db: MemoryDatabase

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "opencode-memory-settings-"))
  db = await openMemoryDatabase(join(directory, "memory.db"), silentLogger())
})

afterAll(() => {
  db.close()
  rmSync(directory, { recursive: true, force: true })
})

beforeEach(() => {
  db.run("DELETE FROM kv")
})

test("deep-merges settings overrides over base options", () => {
  const merged = mergeOptions(
    {
      analyzer: { chain: [{ backend: "opencode", provider: "p", model: "m" }], maxRetries: 1 },
      quality: { autoSave: true, minImportance: 2 },
    },
    { quality: { minImportance: 4 }, ui: { language: "en" } },
  )
  expect(merged.analyzer).toEqual({ chain: [{ backend: "opencode", provider: "p", model: "m" }], maxRetries: 1 })
  expect(merged.quality).toEqual({ autoSave: true, minImportance: 4 })
  expect(merged.ui).toEqual({ language: "en" })
  const config = loadConfig(merged)
  expect(config.quality.minImportance).toBe(4)
  expect(config.ui.language).toBe("en")
})

test("validates settings patches and rejects invalid values", () => {
  const ok = parseSettingsPatch({
    ui: { language: "en" },
    scopes: { global: false },
    context: { budgetTokens: 4000, maxResults: 12 },
    quality: { autoSave: false, minImportance: 3 },
    privacy: { redact: false },
  })
  expect(ok.ok).toBe(true)
  if (ok.ok) {
    expect(ok.patch.ui?.language).toBe("en")
    expect(ok.patch.scopes?.global).toBe(false)
    expect(ok.patch.context?.budgetTokens).toBe(4000)
  }

  expect(parseSettingsPatch({ ui: { language: "de" } }).ok).toBe(false)
  expect(parseSettingsPatch({ context: { budgetTokens: 10 } }).ok).toBe(false)
  expect(parseSettingsPatch({ context: { maxResults: 1.5 } }).ok).toBe(false)
  expect(parseSettingsPatch({ quality: { minImportance: 9 } }).ok).toBe(false)
  expect(parseSettingsPatch({ unknown: {} }).ok).toBe(false)
  expect(parseSettingsPatch(null).ok).toBe(false)
})

test("applies a patch to the live config object", () => {
  const config = loadConfig({})
  const parsed = parseSettingsPatch({
    ui: { language: "en" },
    scopes: { project: false },
    context: { budgetTokens: 4000, maxResults: 12 },
    indexing: { enabled: false, fetchOriginals: false, batchSize: 4, maxBatchesPerRun: 2 },
    quality: { autoSave: false, minImportance: 4, keepHistory: true, autoPrune: true, pruneAfterDays: 30, pruneMaxImportance: 3 },
    privacy: { redact: false },
  })
  expect(parsed.ok).toBe(true)
  if (!parsed.ok) return
  applySettingsPatch(config, parsed.patch)
  expect(config.ui.language).toBe("en")
  expect(config.scopes).toEqual({ global: true, project: false })
  expect(config.context.budgetTokens).toBe(4000)
  expect(config.context.maxResults).toBe(12)
  expect(config.indexing.enabled).toBe(false)
  expect(config.indexing.fetchOriginals).toBe(false)
  expect(config.indexing.batchSize).toBe(4)
  expect(config.quality.autoSave).toBe(false)
  expect(config.quality.minImportance).toBe(4)
  expect(config.quality.keepHistory).toBe(true)
  expect(config.quality.autoPrune).toBe(true)
  expect(config.quality.pruneAfterDays).toBe(30)
  expect(config.quality.pruneMaxImportance).toBe(3)
  expect(config.privacy.redact).toBe(false)
})

test("persists, reads and clears settings overrides", async () => {
  expect(readSettingsOverrides(db)).toEqual({})
  await writeSettingsOverrides(db, { ui: { language: "en" }, quality: { minImportance: 3 } })
  expect(readSettingsOverrides(db)).toEqual({ ui: { language: "en" }, quality: { minImportance: 3 } })
  await clearSettingsOverrides(db)
  expect(readSettingsOverrides(db)).toEqual({})
})
