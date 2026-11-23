import { expect, test } from "bun:test"
import { parseAnalysis, sanitizeFactContent, validateAnalysis } from "../../src/analyzer/schema"

test("parses a plain JSON answer", () => {
  const analysis = parseAnalysis(
    JSON.stringify({
      write: {
        needed: true,
        facts: [
          {
            content: "User prefers Kysely over Prisma",
            category: "technical",
            scope: "global",
            importance: "high",
            action: "add",
            key: "database-library",
            confidence: 0.9,
          },
        ],
      },
      retrieve: { needed: true, queries: [{ query: "database preferences", scope: "global" }] },
    }),
  )
  expect(analysis).not.toBeNull()
  expect(analysis?.write.facts).toHaveLength(1)
  expect(analysis?.write.facts[0]?.importance).toBe(5)
  expect(analysis?.write.facts[0]?.key).toBe("database-library")
  expect(analysis?.retrieve.queries[0]?.query).toBe("database preferences")
})

test("parses JSON inside a code fence and around prose", () => {
  const fenced = parseAnalysis('```json\n{"write":{"needed":false,"facts":[]},"retrieve":{"needed":false,"queries":[]}}\n```')
  expect(fenced?.write.needed).toBe(false)

  const prose = parseAnalysis('Sure! {"write":{"needed":false,"facts":[]},"retrieve":{"needed":false,"queries":[]}} done')
  expect(prose).not.toBeNull()
})

test("returns null for unusable answers", () => {
  expect(parseAnalysis("")).toBeNull()
  expect(parseAnalysis("no json here")).toBeNull()
  expect(parseAnalysis('{"write":')).toBeNull()
  expect(validateAnalysis(null)).toBeNull()
  expect(validateAnalysis([])).toBeNull()
})

test("drops facts when write.needed is false", () => {
  const analysis = validateAnalysis({
    write: { needed: false, facts: [{ content: "x", category: "technical", scope: "global", importance: "low", action: "add" }] },
    retrieve: { needed: false, queries: [] },
  })
  expect(analysis?.write.facts).toEqual([])
})

test("fixes a category that belongs to the other scope", () => {
  const analysis = validateAnalysis({
    write: {
      needed: true,
      facts: [
        { content: "Uses hexagonal architecture", category: "architecture", scope: "global", importance: "medium", action: "add" },
        { content: "User is a backend engineer", category: "identity", scope: "project", importance: "medium", action: "add" },
      ],
    },
    retrieve: { needed: false, queries: [] },
  })
  expect(analysis?.write.facts[0]?.scope).toBe("project")
  expect(analysis?.write.facts[1]?.scope).toBe("global")
})

test("maps unknown categories to other and unknown actions to add", () => {
  const analysis = validateAnalysis({
    write: {
      needed: true,
      facts: [{ content: "Something", category: "made-up", scope: "global", importance: 3, action: "explode" }],
    },
    retrieve: { needed: false, queries: [] },
  })
  expect(analysis?.write.facts[0]?.category).toBe("other")
  expect(analysis?.write.facts[0]?.action).toBe("add")
})

test("normalizes importance and confidence", () => {
  const analysis = validateAnalysis({
    write: {
      needed: true,
      facts: [
        { content: "a", category: "other", scope: "global", importance: "low", action: "add", confidence: 120 },
        { content: "b", category: "other", scope: "global", importance: 99, action: "add", confidence: -1 },
        { content: "c", category: "other", scope: "global", action: "add" },
      ],
    },
    retrieve: { needed: false, queries: [] },
  })
  expect(analysis?.write.facts[0]?.importance).toBe(2)
  expect(analysis?.write.facts[0]?.confidence).toBe(1)
  expect(analysis?.write.facts[1]?.importance).toBe(5)
  expect(analysis?.write.facts[1]?.confidence).toBe(0)
  expect(analysis?.write.facts[2]?.importance).toBe(3)
})

test("caps facts and queries", () => {
  const facts = Array.from({ length: 20 }, (_, index) => ({
    content: `fact ${index}`,
    category: "other",
    scope: "global",
    importance: "low",
    action: "add",
  }))
  const queries = Array.from({ length: 20 }, (_, index) => ({ query: `query ${index}`, scope: "weird" }))
  const analysis = validateAnalysis({
    write: { needed: true, facts },
    retrieve: { needed: true, queries },
  })
  expect(analysis?.write.facts).toHaveLength(8)
  expect(analysis?.retrieve.queries).toHaveLength(4)
  expect(analysis?.retrieve.queries[0]?.scope).toBe("both")
})

test("ignores facts without content", () => {
  const analysis = validateAnalysis({
    write: { needed: true, facts: [{ category: "other", scope: "global", importance: "low", action: "add" }] },
    retrieve: { needed: true, queries: [{ query: "" }] },
  })
  expect(analysis?.write.facts).toEqual([])
  expect(analysis?.retrieve.queries).toEqual([])
})

test("strips correction meta-commentary from a fact", () => {
  expect(sanitizeFactContent("The breakdown happened a week ago in November, not in August as previously recorded.")).toBe(
    "The breakdown happened a week ago in November.",
  )
  expect(sanitizeFactContent("The breakdown was in November; the user corrected the date.")).toBe(
    "The breakdown was in November.",
  )
  expect(sanitizeFactContent("Авто зламалося тиждень тому, а не в серпні, як раніше було.")).toBe(
    "Авто зламалося тиждень тому.",
  )
  expect(sanitizeFactContent("User prefers Kysely over Prisma")).toBe("User prefers Kysely over Prisma")
})

test("sanitizes facts while parsing an analyzer answer", () => {
  const analysis = parseAnalysis(
    JSON.stringify({
      write: {
        needed: true,
        facts: [
          {
            content: "The breakdown happened in November, not in August as previously recorded.",
            category: "personal",
            scope: "global",
            importance: 3,
            key: "car",
          },
        ],
      },
      retrieve: { needed: false, queries: [] },
    }),
  )
  expect(analysis?.write.facts[0]?.content).toBe("The breakdown happened in November.")
})
