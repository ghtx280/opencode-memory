import { expect, test } from "bun:test"
import { parseIndexAnalysis, validateIndexAnalysis } from "../../src/indexing/schema"

test("parses a session index answer", () => {
  const analysis = parseIndexAnalysis(
    JSON.stringify({
      session: { summary: "Migrated the project from Prisma to Kysely.", topics: ["database", "migration"] },
      items: [
        {
          messageId: "msg_1",
          summary: "User asked to migrate the ORM.",
          facts: [{ content: "Project uses Kysely instead of Prisma", kind: "decision", rationale: "Type safety" }],
        },
      ],
    }),
  )
  expect(analysis?.session.topics).toEqual(["database", "migration"])
  expect(analysis?.items[0]?.facts[0]?.kind).toBe("decision")
  expect(analysis?.items[0]?.facts[0]?.rationale).toBe("Type safety")
})

test("accepts fenced JSON and rejects garbage", () => {
  const fenced = parseIndexAnalysis('\u0060\u0060\u0060json\n{"session":{"summary":"x","topics":[]},"items":[]}\n\u0060\u0060\u0060')
  expect(fenced?.session.summary).toBe("x")
  expect(parseIndexAnalysis("nope")).toBeNull()
  expect(parseIndexAnalysis("")).toBeNull()
  expect(validateIndexAnalysis({ session: {}, items: [] })).toBeNull()
})

test("normalizes kinds, trims long text and caps lists", () => {
  const analysis = validateIndexAnalysis({
    session: { summary: "s".repeat(900), topics: Array.from({ length: 20 }, (_, i) => `topic${i}`) },
    items: [
      {
        messageId: "msg_1",
        summary: "summary",
        facts: Array.from({ length: 10 }, (_, i) => ({ content: `fact${i}`, kind: "weird" })),
      },
    ],
  })
  expect(analysis?.session.summary.length).toBe(600)
  expect(analysis?.session.topics).toHaveLength(8)
  expect(analysis?.items[0]?.facts).toHaveLength(4)
  expect(analysis?.items[0]?.facts[0]?.kind).toBe("fact")
})

test("drops items without an id or summary", () => {
  const analysis = validateIndexAnalysis({
    session: { summary: "s", topics: [] },
    items: [{ summary: "no id" }, { messageId: "msg_1" }, { messageId: "msg_2", summary: "ok", facts: [] }],
  })
  expect(analysis?.items).toHaveLength(1)
  expect(analysis?.items[0]?.messageId).toBe("msg_2")
})
