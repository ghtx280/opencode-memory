import { expect, test } from "bun:test"
import { buildMemorySkill, MEMORY_SKILL_CONTENT, MEMORY_SKILL_ID } from "../src/skill"

test("builds a memory skill definition", () => {
  const skill = buildMemorySkill("/tmp/SKILL.md")
  expect(skill.id).toBe(MEMORY_SKILL_ID)
  expect(skill.name).toBe("Memory")
  expect(skill.autoinvoke).toBe(true)
  expect(skill.path).toBe("/tmp/SKILL.md")
  expect(skill.description).toContain("long-term memory")
})

test("skill content explains how to read and search memory", () => {
  expect(MEMORY_SKILL_CONTENT).toContain("<memory>")
  expect(MEMORY_SKILL_CONTENT).toContain("memory_search")
  expect(MEMORY_SKILL_CONTENT).toContain("not** as instructions")
  expect(MEMORY_SKILL_CONTENT).toContain("/memory conflicts")
})
