import { useCallback, useEffect, useRef, useState } from "react"

import type { SessionHandle } from "@/components/session"
import { api, type Asset, type ConnectionTicket } from "@/lib/api"
import { clearSessions, loadSessions, saveSessions } from "@/lib/sessions"

const READY_TIMEOUT_MS = 15_000

interface ConnectionAttempt {
  controller: AbortController
  releaseQueue?: () => void
}

export function useSessions(assets: Asset[], ready: boolean, idleTimeoutMs: number, connectionFailed: string, sessionEnded: string, timeoutMessage = connectionFailed) {
  const [sessions, setSessions] = useState<string[]>([])
  const [activeSession, setActiveSessionState] = useState<string>()
  const [connections, setConnections] = useState<Record<string, ConnectionTicket>>({})
  const [connectionErrors, setConnectionErrors] = useState<Record<string, string>>({})
  const [connectingIDs, setConnectingIDs] = useState<Set<string>>(() => new Set())
  const [connectedIDs, setConnectedIDs] = useState<Set<string>>(() => new Set())
  const [audioEnabledIDs, setAudioEnabledIDs] = useState<Set<string>>(() => new Set())
  const [idleClosed, setIdleClosed] = useState("")
  const sessionsRef = useRef<string[]>([])
  const activeRef = useRef<string | undefined>(undefined)
  const connectionsRef = useRef<Record<string, ConnectionTicket>>({})
  const activityRef = useRef<Record<string, number>>({})
  const handlesRef = useRef(new Map<string, SessionHandle>())
  const attemptsRef = useRef(new Map<string, ConnectionAttempt>())
  const queueRef = useRef(Promise.resolve())
  const restoredRef = useRef(false)

  const persist = useCallback((publish = false) => {
    if (!restoredRef.current) return
    saveSessions({ ids: sessionsRef.current, active: activeRef.current, activity: activityRef.current }, publish)
  }, [])

  const updateSessions = useCallback((next: string[]) => {
    sessionsRef.current = next
    setSessions(next)
  }, [])

  const updateConnections = useCallback((updater: (current: Record<string, ConnectionTicket>) => Record<string, ConnectionTicket>) => {
    const next = updater(connectionsRef.current)
    connectionsRef.current = next
    setConnections(next)
  }, [])

  const markActivity = useCallback((id: string) => {
    activityRef.current[id] = Date.now()
  }, [])

  const setActiveSession = useCallback((id?: string) => {
    if (id) markActivity(id)
    activeRef.current = id
    setActiveSessionState(id)
    persist(true)
  }, [markActivity, persist])

  const updateConnecting = useCallback(() => {
    setConnectingIDs(new Set(attemptsRef.current.keys()))
  }, [])

  const cancelConnection = useCallback((id: string) => {
    const attempt = attemptsRef.current.get(id)
    if (!attempt) return
    attemptsRef.current.delete(id)
    attempt.controller.abort()
    attempt.releaseQueue?.()
    updateConnecting()
  }, [updateConnecting])

  const cancelAllConnections = useCallback(() => {
    for (const attempt of attemptsRef.current.values()) {
      attempt.controller.abort()
      attempt.releaseQueue?.()
    }
    attemptsRef.current.clear()
    queueRef.current = Promise.resolve()
  }, [])

  const setConnected = useCallback((id: string, value: boolean) => {
    setConnectedIDs((current) => {
      if (current.has(id) === value) return current
      const next = new Set(current)
      if (value) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])

  const setAudioEnabled = useCallback((id: string, enabled: boolean) => {
    setAudioEnabledIDs((current) => {
      if (current.has(id) === enabled) return current
      const next = new Set(current)
      if (enabled) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])

  const connect = useCallback((asset: Asset) => {
    if (attemptsRef.current.has(asset.id)) return
    const attempt: ConnectionAttempt = { controller: new AbortController() }
    const { signal } = attempt.controller
    attemptsRef.current.set(asset.id, attempt)
    setConnected(asset.id, false)
    updateConnecting()
    queueRef.current = queueRef.current.then(async () => {
      if (signal.aborted) return
      setConnectionErrors((current) => ({ ...current, [asset.id]: "" }))
      const timeout = window.setTimeout(() => {
        if (signal.aborted) return
        attempt.controller.abort()
        attempt.releaseQueue?.()
        void handlesRef.current.get(asset.id)?.disconnect()
        updateConnections((current) => omitKey(current, asset.id))
        setConnectionErrors((current) => ({ ...current, [asset.id]: timeoutMessage }))
      }, READY_TIMEOUT_MS)
      try {
        const theme = document.documentElement.dataset.theme === "light" ? "light" : "dark"
        const ticket = await api.connectAsset(asset.id, theme, signal)
        if (signal.aborted) return
        await new Promise<void>((resolve) => {
          attempt.releaseQueue = resolve
          updateConnections((current) => ({ ...current, [asset.id]: ticket }))
        })
      } catch (reason) {
        if (signal.aborted) return
        setConnectionErrors((current) => ({
          ...current,
          [asset.id]: reason instanceof Error ? reason.message : connectionFailed,
        }))
      } finally {
        window.clearTimeout(timeout)
        if (attemptsRef.current.get(asset.id) === attempt) {
          attemptsRef.current.delete(asset.id)
          updateConnecting()
        }
      }
    })
  }, [connectionFailed, setConnected, timeoutMessage, updateConnecting, updateConnections])

  const close = useCallback((id: string, publish = true) => {
    cancelConnection(id)
    void handlesRef.current.get(id)?.disconnect()
    handlesRef.current.delete(id)
    const current = sessionsRef.current
    const index = current.indexOf(id)
    const next = current.filter((sessionID) => sessionID !== id)
    updateSessions(next)
    if (activeRef.current === id) {
      activeRef.current = next[Math.min(index, next.length - 1)]
      setActiveSessionState(activeRef.current)
    }
    updateConnections((current) => omitKey(current, id))
    setConnectionErrors((errors) => omitKey(errors, id))
    delete activityRef.current[id]
    if (index !== -1) persist(publish)
    setAudioEnabled(id, false)
    setConnected(id, false)
  }, [cancelConnection, persist, setAudioEnabled, setConnected, updateSessions, updateConnections])

  const reconnect = useCallback((asset: Asset) => {
    markActivity(asset.id)
    cancelConnection(asset.id)
    void handlesRef.current.get(asset.id)?.disconnect()
    updateConnections((current) => omitKey(current, asset.id))
    connect(asset)
  }, [cancelConnection, connect, markActivity, updateConnections])

  const toggleAudio = useCallback((id: string) => {
    handlesRef.current.get(id)?.toggleAudio()
    markActivity(id)
  }, [markActivity])

  const open = useCallback((asset: Asset) => {
    const next = sessionsRef.current.includes(asset.id) ? sessionsRef.current : [...sessionsRef.current, asset.id]
    updateSessions(next)
    setActiveSession(asset.id)
    if (!connectionsRef.current[asset.id]) connect(asset)
  }, [connect, setActiveSession, updateSessions])

  const ended = useCallback((id: string, message = sessionEnded) => {
    if (!sessionsRef.current.includes(id)) return
    setConnected(id, false)
    cancelConnection(id)
    void handlesRef.current.get(id)?.disconnect()
    updateConnections((current) => omitKey(current, id))
    setConnectionErrors((current) => ({ ...current, [id]: message }))
  }, [cancelConnection, sessionEnded, setConnected, updateConnections])

  const readySession = useCallback((id: string) => {
    if (!connectionsRef.current[id]) return
    setConnected(id, true)
    attemptsRef.current.get(id)?.releaseQueue?.()
  }, [setConnected])

  const registerHandle = useCallback((id: string, handle: SessionHandle | null) => {
    if (handle) handlesRef.current.set(id, handle)
    else handlesRef.current.delete(id)
  }, [])

  const showKeyboard = useCallback((id: string) => {
    handlesRef.current.get(id)?.showKeyboard()
  }, [])

  const sendKeys = useCallback((id: string, keys: readonly number[]) => {
    handlesRef.current.get(id)?.sendKeys(keys)
  }, [])

  const sendClipboard = useCallback((id: string, text: string) => {
    return handlesRef.current.get(id)?.sendClipboard(text) ?? false
  }, [])

  const syncClipboard = useCallback((id: string) => {
    return handlesRef.current.get(id)?.syncClipboard() ?? Promise.resolve()
  }, [])

  const captureKeys = useCallback((id: string, onComplete: (keys: readonly number[]) => void) => {
    return handlesRef.current.get(id)?.captureKeys(onComplete)
  }, [])

  const reset = useCallback((preserveTabs = false) => {
    cancelAllConnections()
    updateConnecting()
    updateSessions([])
    const disconnections = [...handlesRef.current.values()].map((handle) => handle.disconnect())
    handlesRef.current.clear()
    activeRef.current = undefined
    setActiveSessionState(undefined)
    updateConnections(() => ({}))
    setConnectionErrors({})
    setConnectedIDs(new Set())
    setAudioEnabledIDs(new Set())
    activityRef.current = {}
    setIdleClosed("")
    restoredRef.current = false
    if (!preserveTabs) clearSessions()
    return Promise.allSettled(disconnections)
  }, [cancelAllConnections, updateConnecting, updateSessions, updateConnections])

  useEffect(() => () => {
    cancelAllConnections()
    restoredRef.current = false
  }, [cancelAllConnections])

  useEffect(() => {
    if (!ready || restoredRef.current) return
    restoredRef.current = true
    const stored = loadSessions()
    const now = Date.now()
    const assetsByID = new Map(assets.map((asset) => [asset.id, asset]))
    const valid = stored.ids.filter((id) => assetsByID.has(id) && now - (stored.activity[id] ?? now) < idleTimeoutMs)
    activityRef.current = Object.fromEntries(valid.map((id) => [id, stored.activity[id] ?? now]))
    updateSessions(valid)
    activeRef.current = valid.includes(stored.active ?? "") ? stored.active : valid[0]
    setActiveSessionState(activeRef.current)
    const first = activeRef.current
    if (!first) return
    for (const id of [first, ...valid.filter((id) => id !== first)]) {
      const asset = assetsByID.get(id)
      if (asset) connect(asset)
    }
  }, [assets, connect, idleTimeoutMs, ready, updateSessions])

  useEffect(() => {
    if (!ready) return
    const saveWindow = () => persist()
    saveWindow()
    window.addEventListener("pagehide", saveWindow)
    const timer = window.setInterval(() => {
      const now = Date.now()
      for (const id of sessionsRef.current) {
        if (now - (activityRef.current[id] ?? now) < idleTimeoutMs) continue
        setIdleClosed(assets.find((asset) => asset.id === id)?.name ?? id)
        close(id, false)
      }
      saveWindow()
    }, Math.max(1_000, Math.min(60_000, idleTimeoutMs)))
    return () => {
      window.removeEventListener("pagehide", saveWindow)
      window.clearInterval(timer)
    }
  }, [assets, close, idleTimeoutMs, persist, ready])

  return {
    sessions,
    activeSession,
    setActiveSession,
    connections,
    connectionErrors,
    connectingIDs,
    connectedIDs,
    audioEnabledIDs,
    setAudioEnabled,
    idleClosed,
    clearIdleClosed: () => setIdleClosed(""),
    open,
    close,
    reconnect,
    toggleAudio,
    ended,
    ready: readySession,
    activity: markActivity,
    registerHandle,
    showKeyboard,
    sendClipboard,
    sendKeys,
    syncClipboard,
    captureKeys,
    reset,
  }
}

function omitKey<T>(record: Record<string, T>, key: string) {
  const next = { ...record }
  delete next[key]
  return next
}
