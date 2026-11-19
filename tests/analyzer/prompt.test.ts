import { expect, test } from "bun:test"
import { buildPrompts } from "../../src/analyzer/prompt"

test("includes project, existing keys and the message", () => {
  const prompts = buildPrompts({
    message: "I use bun instead of npm",
    projectId: "proj-1",
    existingKeys: ["package-manager", "database"],
    maxChars: 2_000,
  })
  expect(prompts.user).toContain("Project: proj-1")
  expect(prompts.user).toContain("Existing memory keys: package-manager, database")
  expect(prompts.user).toContain("I use bun instead of npm")
  expect(prompts.combined.startsWith(prompts.system)).toBe(true)
  expect(prompts.system).toContain("third person")
})

test("handles a missing project and no keys", () => {
  const prompts = buildPrompts({ message: "hello", projectId: null, existingKeys: [], maxChars: 100 })
  expect(prompts.user).toContain("Project: none")
  expect(prompts.user).toContain("Existing memory keys: none")
})

test("truncates long messages", () => {
  const prompts = buildPrompts({ message: "a".repeat(500), projectId: null, existingKeys: [], maxChars: 50 })
  const messageLine = prompts.user.split("\n").at(-1) ?? ""
  expect(messageLine.length).toBe(50)
})

test("caps the number of existing keys", () => {
  const keys = Array.from({ length: 100 }, (_, index) => `key-${index}`)
  const prompts = buildPrompts({ message: "x", projectId: null, existingKeys: keys, maxChars: 100 })
  expect(prompts.user).toContain("key-39")
  expect(prompts.user).not.toContain("key-40")
})
