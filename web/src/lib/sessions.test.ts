import { beforeEach, describe, expect, it } from "vitest"

import { clearSessions, loadSessions, saveSessions } from "./sessions"

describe("session storage", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, "sessionStorage", { configurable: true, writable: true, value: memoryStorage() })
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: memoryStorage() })
  })

  it("restores unique sessions and the active tab", () => {
    saveSessions({ ids: ["one", "two", "one"], active: "two", activity: { one: 1, two: 2 } })
    expect(loadSessions()).toEqual({ ids: ["one", "two"], active: "two", activity: { one: 1, two: 2 } })
  })

  it("keeps window restores independent and ignores stale background writes", () => {
    const first = sessionStorage
    const one = { ids: ["one"], active: "one", activity: { one: 1 } }
    const two = { ids: ["two"], active: "two", activity: { two: 2 } }
    saveSessions(one)
    globalThis.sessionStorage = memoryStorage()
    expect(loadSessions()).toEqual(one)
    saveSessions(two)
    globalThis.sessionStorage = first
    expect(loadSessions()).toEqual(one)
    saveSessions({ ...one, activity: { one: 3 } }, false)
    expect(loadSessions().activity.one).toBe(3)
    globalThis.sessionStorage = memoryStorage()
    expect(loadSessions()).toEqual(two)
    clearSessions()
    expect(loadSessions().ids).toEqual([])
  })

  it("falls back safely when stored data is invalid", () => {
    localStorage.setItem("awsl-remotex.sessions", "{")
    expect(loadSessions()).toEqual({ ids: [], activity: {} })
  })
})

function memoryStorage(): Storage {
  const values = new Map<string, string>()
  return {
    get length() { return values.size },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => { values.delete(key) },
    setItem: (key, value) => { values.set(key, String(value)) },
  }
}
