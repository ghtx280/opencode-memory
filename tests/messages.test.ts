import { expect, test } from "bun:test"
import { lastAssistantTurn, lastUserMessage, looksSyntheticText, messageText, syntheticPromptReason, syntheticReason, toIndexableMessages } from "../src/messages"

test("detects injected blocks by metadata source and by reserved tag", () => {
  expect(syntheticReason({ role: "user", text: "hello", metadata: { source: "subagent" } })).toBe("metadata.source=subagent")
  expect(syntheticReason({ role: "user", text: "hello", metadata: { childID: "ses_child" } })).toBe("metadata.childID")
  expect(syntheticReason({ role: "user", text: "hello", type: "synthetic" })).toBe("type=synthetic")
  expect(syntheticReason({ role: "user", text: "  <background-result kind=\"subagent\">x</background-result>" })).toBe("text-prefix")
  expect(syntheticReason({ role: "user", text: "  <system-update>x</system-update>" })).toBe("text-prefix")
})

test("keeps real user messages and assistant replies", () => {
  expect(syntheticReason({ role: "user", text: "привіт" })).toBeNull()
  expect(syntheticReason({ role: "assistant", text: "вітаю" })).toBeNull()
  expect(looksSyntheticText("звичайний текст")).toBe(false)
})

test("lastUserMessage ignores synthetic turns and returns the last real one", () => {
  const messages = [
    { role: "user", id: "m1", content: "справжнє питання" },
    { role: "assistant", id: "m2", content: "відповідь" },
    { role: "user", id: "m3", content: "текст звіту", metadata: { source: "subagent" } },
    { role: "user", id: "m4", content: "<background-result kind=\"subagent\">x</background-result>" },
  ]
  expect(lastUserMessage(messages)?.id).toBe("m1")
  expect(lastUserMessage(messages)?.text).toBe("справжнє питання")
})

test("lastUserMessage returns undefined when every user turn is synthetic", () => {
  expect(lastUserMessage([{ role: "user", content: "<system-update>x</system-update>" }])).toBeUndefined()
})

test("syntheticPromptReason combines prompt metadata and text", () => {
  expect(syntheticPromptReason({ text: "привіт" })).toBeNull()
  expect(syntheticPromptReason({ text: "привіт", metadata: { source: "memory-command" } })).toBe("metadata.source=memory-command")
  expect(syntheticPromptReason({ text: "<background-result kind=\"subagent\">x</background-result>" })).toBe("text-prefix")
})

test("indexing skips synthetic user turns but keeps assistant ones", () => {
  const messages = [
    { role: "user", id: "m1", content: "справжнє питання" },
    { role: "user", id: "m2", content: "звіт субагента", metadata: { source: "subagent" } },
    { role: "assistant", id: "m3", content: "відповідь" },
  ]
  expect(toIndexableMessages(messages).map((message) => message.id)).toEqual(["m1", "m3"])
})


test("picks the assistant final reply after the latest real user message", () => {
  const turn = lastAssistantTurn([
    { id: "u1", role: "user", content: "old question" },
    { id: "a1", role: "assistant", content: "old answer" },
    { id: "u2", role: "user", content: "what is my OS?" },
    { id: "a2", role: "assistant", content: [{ type: "text", text: "Your OS is Fedora 43." }] },
    { id: "s1", role: "user", metadata: { source: "memory-command" }, content: "synthetic" },
  ])
  expect(turn?.question.id).toBe("u2")
  expect(turn?.question.text).toBe("what is my OS?")
  expect(turn?.answer.id).toBe("a2")
  expect(turn?.answer.text).toBe("Your OS is Fedora 43.")
})

test("returns no assistant turn when the latest message is still a user prompt", () => {
  expect(lastAssistantTurn([{ id: "u1", role: "user", content: "hello" }])).toBeUndefined()
})
