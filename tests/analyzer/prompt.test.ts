import { expect, test } from "bun:test"
import { buildAnswerPrompts, buildPrompts } from "../../src/analyzer/prompt"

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

test("passes existing memory contents so updates keep every detail", () => {
  const prompts = buildPrompts({
    message: "My car also has a new battery",
    projectId: null,
    existingKeys: ["car"],
    existingMemories: [{ key: "car", content: "User drives a Chevrolet Aveo and uses 95E petrol" }],
    maxChars: 100,
  })
  expect(prompts.user).toContain("Existing memories (base for updates")
  expect(prompts.user).toContain("- car: User drives a Chevrolet Aveo and uses 95E petrol")
  expect(prompts.system).toContain("keep every still-true detail")
  expect(prompts.system).toContain("NEW specific key")
  expect(prompts.system).toContain("EXACT language")
})


test("builds strict answer prompts with question, answer and update hints", () => {
  const prompts = buildAnswerPrompts({
    question: "Яка в мене ОС?",
    answer: "У тебе Fedora 43.",
    projectId: null,
    existingKeys: ["os"],
    existingMemories: [{ key: "os", content: "User's OS is Fedora 42" }],
    maxChars: 1000,
  })
  expect(prompts.user).toContain("User question:")
  expect(prompts.user).toContain("Яка в мене ОС?")
  expect(prompts.user).toContain("Assistant final answer:")
  expect(prompts.user).toContain("У тебе Fedora 43.")
  expect(prompts.user).toContain("- os: User's OS is Fedora 42")
  expect(prompts.system).toContain("Never invent facts")
  expect(prompts.system).toContain("action=\"update\"")
  expect(prompts.system).toContain("write.needed=false")
  expect(prompts.combined.startsWith(prompts.system)).toBe(true)
})
