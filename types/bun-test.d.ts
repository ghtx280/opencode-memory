/**
 * Minimal declarations for Bun's test runner so `tsc --noEmit` can typecheck the
 * test suite without pulling in the full Bun type definitions.
 */
declare module "bun:test" {
  export function test(name: string, fn: () => void | Promise<void>): void
  export function beforeAll(fn: () => void | Promise<void>): void
  export function afterAll(fn: () => void | Promise<void>): void
  export function beforeEach(fn: () => void | Promise<void>): void
  export function afterEach(fn: () => void | Promise<void>): void
  export function describe(name: string, fn: () => void): void
  export function expect(value: unknown): {
    toBe(expected: unknown): void
    toEqual(expected: unknown): void
    toHaveLength(expected: number): void
    toContain(expected: unknown): void
    toBeTruthy(): void
    toBeFalsy(): void
    toBeUndefined(): void
    toBeDefined(): void
    toBeNull(): void
    toThrow(): void
    toBeGreaterThan(expected: number): void
    toBeGreaterThanOrEqual(expected: number): void
    toBeLessThan(expected: number): void
    toBeLessThanOrEqual(expected: number): void
    toBeGreaterThanOrEqual(expected: number): void
    not: {
      toBe(expected: unknown): void
      toEqual(expected: unknown): void
      toContain(expected: unknown): void
      toBeNull(): void
      toBeUndefined(): void
    }
  }
}
