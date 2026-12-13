import { readLocalStorage, writeLocalStorage } from "./local-storage"

const STORAGE_KEY = "awsl-remotex.sessions"

export interface StoredSessions {
  ids: string[]
  active?: string
  activity: Record<string, number>
}

function windowSnapshot() {
  try {
    return globalThis.sessionStorage?.getItem(STORAGE_KEY) ?? null
  } catch {
    return null
  }
}

export function loadSessions(): StoredSessions {
  try {
    const value = JSON.parse(windowSnapshot() ?? readLocalStorage(STORAGE_KEY) ?? "null") as Partial<StoredSessions> | null
    if (!value || !Array.isArray(value.ids)) return { ids: [], activity: {} }
    const ids = [...new Set(value.ids.filter((id): id is string => typeof id === "string"))]
    const activity = Object.fromEntries(Object.entries(value.activity ?? {}).filter((entry) => Number.isFinite(entry[1])))
    return { ids, active: ids.includes(value.active ?? "") ? value.active : ids[0], activity }
  } catch {
    return { ids: [], activity: {} }
  }
}

export function saveSessions(value: StoredSessions, publish = true) {
  const snapshot = JSON.stringify(value)
  if (publish || windowSnapshot() === readLocalStorage(STORAGE_KEY)) {
    writeLocalStorage(STORAGE_KEY, snapshot)
  }
  try {
    globalThis.sessionStorage?.setItem(STORAGE_KEY, snapshot)
  } catch {
    return
  }
}

export function clearSessions() {
  writeLocalStorage(STORAGE_KEY, null)
  try {
    globalThis.sessionStorage?.removeItem(STORAGE_KEY)
  } catch {
    return
  }
}
