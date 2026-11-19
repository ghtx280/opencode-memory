import { expect, test } from "bun:test"
import type { AnalyzerBackend } from "../../src/analyzer/backends"
import { AnalyzerChain } from "../../src/analyzer/chain"
import type { AnalyzerEntry } from "../../src/config"
import { silentLogger } from "../../src/logging"

const ENTRY: AnalyzerEntry = { backend: "opencode", provider: "kilo", model: "a:free" }

function backend(label: string, run: () => Promise<string>): AnalyzerBackend {
  return { label, complete: run }
}

const VALID = JSON.stringify({
  write: { needed: true, facts: [{ content: "x", category: "other", scope: "global", importance: "low", action: "add" }] },
  retrieve: { needed: false, queries: [] },
})

test("falls through to the next link when the first fails", async () => {
  const calls: string[] = []
  const chain = new AnalyzerChain(
    [
      { entry: ENTRY, backend: backend("first", async () => { calls.push("first"); throw new Error("429") }) },
      { entry: ENTRY, backend: backend("second", async () => { calls.push("second"); return VALID }) },
    ],
    { cooldownMs: 60_000, maxRetries: 0, log: silentLogger() },
  )

  const result = await chain.analyze({ system: "s", user: "u", combined: "c" })
  expect(result?.label).toBe("second")
  expect(result?.analysis.write.facts).toHaveLength(1)
  expect(calls).toEqual(["first", "second"])
})

test("returns null when every link fails", async () => {
  const chain = new AnalyzerChain(
    [{ entry: ENTRY, backend: backend("only", async () => { throw new Error("timeout") }) }],
    { cooldownMs: 60_000, maxRetries: 0, log: silentLogger() },
  )
  expect(await chain.analyze({ system: "s", user: "u", combined: "c" })).toBeNull()
  const status = chain.status()
  expect(status[0]?.healthy).toBe(false)
  expect(status[0]?.lastError).toContain("timeout")
})

test("skips a link during its cooldown", async () => {
  let clock = 1_000
  let calls = 0
  const chain = new AnalyzerChain(
    [
      {
        entry: ENTRY,
        backend: backend("flaky", async () => {
          calls++
          throw new Error("boom")
        }),
      },
      { entry: ENTRY, backend: backend("good", async () => VALID) },
    ],
    { cooldownMs: 60_000, maxRetries: 0, log: silentLogger(), now: () => clock },
  )

  await chain.analyze({ system: "s", user: "u", combined: "c" })
  expect(calls).toBe(1)

  clock += 1_000
  await chain.analyze({ system: "s", user: "u", combined: "c" })
  expect(calls).toBe(1) // still cooling down

  clock += 120_000
  await chain.analyze({ system: "s", user: "u", combined: "c" })
  expect(calls).toBe(2) // tried again after the cooldown
})

test("treats invalid JSON as a failed attempt", async () => {
  const chain = new AnalyzerChain(
    [{ entry: ENTRY, backend: backend("garbage", async () => "not json") }],
    { cooldownMs: 60_000, maxRetries: 1, log: silentLogger() },
  )
  expect(await chain.analyze({ system: "s", user: "u", combined: "c" })).toBeNull()
  expect(chain.status()[0]?.failures).toBe(2)
})

test("retries the same link before moving on", async () => {
  let attempts = 0
  const chain = new AnalyzerChain(
    [
      {
        entry: ENTRY,
        backend: backend("retry", async () => {
          attempts++
          if (attempts < 3) throw new Error("transient")
          return VALID
        }),
      },
    ],
    { cooldownMs: 60_000, maxRetries: 2, log: silentLogger() },
  )
  const result = await chain.analyze({ system: "s", user: "u", combined: "c" })
  expect(result?.label).toBe("retry")
  expect(attempts).toBe(3)
  expect(chain.status()[0]?.healthy).toBe(true)
})
