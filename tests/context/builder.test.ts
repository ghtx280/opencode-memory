import { expect, test } from "bun:test"
import { buildContextBlock } from "../../src/context/builder"
import type { ChunkHit, SessionHit, TopicHit } from "../../src/indexing/knowledge"
import type { SearchHit } from "../../src/memory/types"

function memory(id: number, content: string, scope: "global" | "project" = "global"): SearchHit {
  return {
    id,
    scope,
    projectId: scope === "project" ? "proj" : null,
    category: "technical",
    content,
    key: null,
    contentHash: `hash-${id}`,
    importance: 3,
    confidence: 0.8,
    status: "active",
    sourceType: "manual",
    sourceSessionId: null,
    sourceMessageId: null,
    createdAt: 0,
    updatedAt: 0,
    lastUsedAt: null,
    useCount: 0,
    score: 0,
  }
}

function topic(id: number, title: string): TopicHit {
  return {
    id,
    sessionId: "ses_1",
    projectId: "proj",
    title,
    summary: null,
    kind: "decision",
    rationale: "because",
    sourceMessageId: "msg_1",
    createdAt: 0,
    score: 0,
  }
}

function session(): SessionHit {
  return {
    sessionId: "ses_1",
    projectId: "proj",
    title: "Migration",
    summary: "Moved to Kysely",
    topics: null,
    messageCount: 2,
    chunkCount: 1,
    indexedThrough: "msg_1",
    createdAt: 0,
    updatedAt: 0,
    parentId: null,
    forkOf: null,
    score: 0,
  }
}

function chunk(): ChunkHit {
  return {
    id: 1,
    sessionId: "ses_1",
    projectId: "proj",
    messageId: "msg_1",
    messageIndex: 0,
    role: "user",
    summary: "discussed migration",
    preview: "We migrated to Kysely",
    startOffset: 0,
    endOffset: 20,
    createdAt: 0,
    score: 0,
  }
}

const memories = Array.from({ length: 8 }, (_, index) =>
  memory(index + 1, `Memory number ${index} with enough words to consume the budget quickly`),
)

test("respects the memory share and still includes knowledge", () => {
  const block = buildContextBlock({
    memories,
    topics: [topic(1, "Project uses Kysely")],
    sessions: [session()],
    chunks: [chunk()],
    originals: [{ sessionId: "ses_1", messageId: "msg_1", text: "Original text" }],
    budgetTokens: 120,
    shares: { memory: 0.1, knowledge: 0.9, originals: 0 },
  })
  expect(block).not.toBeNull()
  expect(block).toContain("Project uses Kysely")
  expect(block).toContain("Earlier sessions")
  expect(block).not.toContain("Original fragments")
  const memoryLines = (block ?? "").split("\n").filter((line) => line.startsWith("- (global/"))
  expect(memoryLines.length).toBeLessThan(memories.length)
})

test("a zero share removes a section entirely", () => {
  const block = buildContextBlock({
    memories,
    topics: [topic(1, "Project uses Kysely")],
    budgetTokens: 200,
    shares: { memory: 1, knowledge: 0, originals: 0 },
  })
  expect(block).toContain("Global memory")
  expect(block).not.toContain("Decisions and facts")
})

test("returns null when every section is empty", () => {
  expect(
    buildContextBlock({ memories: [], topics: [], sessions: [], chunks: [], originals: [], budgetTokens: 100 }),
  ).toBeNull()
})
