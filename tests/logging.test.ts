import { expect, test } from "bun:test"
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createFileWriter, logDay } from "../src/logging"

function withTempDir(run: (directory: string) => void): void {
  const directory = mkdtempSync(join(tmpdir(), "opencode-memory-log-"))
  try {
    run(directory)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

test("logDay uses the local calendar day", () => {
  expect(logDay(new Date(2026, 11, 3, 23, 59))).toBe("2026-12-03")
  expect(logDay(new Date(2026, 0, 1, 0, 0))).toBe("2026-01-01")
})

test("writes one file per day and rotates after midnight", () => {
  withTempDir((directory) => {
    let now = new Date(2026, 11, 3, 23, 59, 0)
    const write = createFileWriter({ file: join(directory, "memory.log"), now: () => now })
    write("info", "first line")
    now = new Date(2026, 11, 4, 0, 0, 1)
    write("info", "second line")

    expect(readdirSync(directory).sort()).toEqual(["memory-2026-12-03.log", "memory-2026-12-04.log"])
    expect(readFileSync(join(directory, "memory-2026-12-03.log"), "utf8")).toContain("first line")
    expect(readFileSync(join(directory, "memory-2026-12-04.log"), "utf8")).toContain("second line")
  })
})

test("appends to the same file within one day", () => {
  withTempDir((directory) => {
    const now = new Date(2026, 11, 3, 10, 0, 0)
    const write = createFileWriter({ file: join(directory, "memory.log"), now: () => now })
    write("info", "one")
    write("info", "two")
    const content = readFileSync(join(directory, "memory-2026-12-03.log"), "utf8")
    expect(content.indexOf("one")).toBeLessThan(content.indexOf("two"))
  })
})

test("treats a directory path as a daily log directory", () => {
  withTempDir((directory) => {
    const write = createFileWriter({ file: directory, now: () => new Date(2026, 11, 3, 12, 0, 0) })
    write("info", "hello")
    expect(readdirSync(directory)).toEqual(["memory-2026-12-03.log"])
    expect(readFileSync(join(directory, "memory-2026-12-03.log"), "utf8")).toContain("hello")
  })
})

test("removes files older than keepDays and keeps recent ones", () => {
  withTempDir((directory) => {
    writeFileSync(join(directory, "memory-2026-11-01.log"), "old\n")
    writeFileSync(join(directory, "memory-2026-11-10.log"), "old\n")
    writeFileSync(join(directory, "memory-2026-12-01.log"), "recent\n")
    writeFileSync(join(directory, "other-2026-11-01.log"), "unrelated\n")

    const write = createFileWriter({
      file: join(directory, "memory.log"),
      keepDays: 14,
      now: () => new Date(2026, 11, 3, 12, 0, 0),
    })
    write("info", "today")

    expect(readdirSync(directory).sort()).toEqual(["memory-2026-12-01.log", "memory-2026-12-03.log", "other-2026-11-01.log"])
  })
})

test("stops writing when the file reaches maxFileBytes and notes it once", () => {
  withTempDir((directory) => {
    const now = new Date(2026, 11, 3, 12, 0, 0)
    const write = createFileWriter({ file: join(directory, "memory.log"), maxFileBytes: 120, now: () => now })
    write("info", "x".repeat(60))
    write("info", "second line that must not be written")
    write("info", "third line that must not be written")

    const content = readFileSync(join(directory, "memory-2026-12-03.log"), "utf8")
    expect(content).toContain("x".repeat(60))
    expect(content).not.toContain("second line")
    expect(content).not.toContain("third line")
    expect(content.match(/log size cap reached/g)).toHaveLength(1)
  })
})
