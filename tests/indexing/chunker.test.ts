import { expect, test } from "bun:test"
import { fallbackSummary, previewOf, splitText } from "../../src/indexing/chunker"

test("keeps a short message as one fragment", () => {
  const text = "User prefers Kysely over Prisma."
  const segments = splitText(text, 200)
  expect(segments).toHaveLength(1)
  expect(segments[0]?.text).toBe(text)
  expect(segments[0]?.start).toBe(0)
  expect(segments[0]?.end).toBe(text.length)
})

test("splits long text into fragments that map back to offsets", () => {
  const text = Array.from({ length: 40 }, (_, index) => `word${index}`).join(" ")
  const segments = splitText(text, 80)
  expect(segments.length).toBeGreaterThan(1)
  for (const segment of segments) {
    expect(text.slice(segment.start, segment.end)).toBe(segment.text)
    expect(segment.text.length).toBeLessThanOrEqual(80)
  }
  expect(segments.map((segment) => segment.text).join(" ").replace(/\s+/g, " ")).toBe(text)
})

test("keeps paragraphs together when they fit", () => {
  const text = "First paragraph.\n\nSecond paragraph."
  const segments = splitText(text, 100)
  expect(segments).toHaveLength(2)
  expect(segments[0]?.text).toBe("First paragraph.")
  expect(segments[1]?.text).toBe("Second paragraph.")
})

test("trims previews and summaries", () => {
  const long = "a".repeat(500)
  expect(previewOf(long, 100).length).toBe(100)
  expect(previewOf(long, 100).endsWith("…")).toBe(true)
  expect(fallbackSummary("Short sentence. Another one.")).toBe("Short sentence.")
  expect(fallbackSummary("")).toBe("")
})
