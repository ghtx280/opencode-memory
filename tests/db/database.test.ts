import { expect, test } from "bun:test"
import { homedir } from "node:os"
import { join } from "node:path"
import { expandHome } from "../../src/db/database"

test("expands a leading tilde", () => {
  expect(expandHome("~/memory/memory.db")).toBe(join(homedir(), "memory/memory.db"))
  expect(expandHome("~")).toBe(homedir())
  expect(expandHome("/abs/path.db")).toBe("/abs/path.db")
  expect(expandHome(":memory:")).toBe(":memory:")
})
