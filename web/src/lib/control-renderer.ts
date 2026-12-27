import type { Client } from "guacamole-common-js"
import type { Asset } from "./api"
import { buildGuacamoleConnectData, classifyGuacamoleFailure, type GuacamoleAuthResponse } from "./guacamole-connection"
import { sendKeyCombination } from "./guacamole-keys"
import { assertGuacamoleSDK } from "./guacamole-sdk"
import { parseShortcut } from "./shortcuts"

const sdk = assertGuacamoleSDK(window.Guacamole)
const sessions = new Map<string, Session>()
declare function disconnectRemote(id: string): Promise<boolean>
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
let idleMs = 900_000

interface Session {
  client: Client
  asset: Asset
  idleTimer?: number
  position?: "remote" | "input"
  cursorImage?: HTMLCanvasElement
}

function initialize(timeout: number) {
  idleMs = Math.min(timeout, idleMs)
}

function info(sessionId: string, { client, asset, position, cursorImage }: Session) {
  const display = client.getDisplay()
  const width = display.getWidth()
  const height = display.getHeight()
  const { cursorX: x, cursorY: y } = display
  const shape = asset.settings?.vnc?.cursor === "remote" ? "embedded" : cursorImage ? "remote" : "local"
  const cursor = position && x >= 0 && y >= 0 && x < width && y < height ? { x, y, source: position, shape } : null
  return { sessionId, assetId: asset.id, name: asset.name, protocol: asset.protocol, width, height, cursor }
}

function listSessions() {
  return Array.from(sessions, ([id, session]) => info(id, session))
}

async function disconnect(id: string) {
  const session = sessions.get(id)
  if (!session) return { disconnected: false }
  window.clearTimeout(session.idleTimer)
  sessions.delete(id)
  session.client.disconnect()
  return { disconnected: true, revoked: await disconnectRemote(id) }
}

async function connect(input: CaptureOptions & {
  asset: Asset; auth: GuacamoleAuthResponse; tunnelTicket?: string; sessionId: string; width?: number; height?: number
}) {
  if (sessions.size >= 8) throw new Error("Disconnect a session first")
  const { asset, auth, tunnelTicket, sessionId, width = 1280, height = 800, waitMs = 300 } = input
  const signal = AbortSignal.timeout(25_000)
  const tunnel = new sdk.WebSocketTunnel("/guacamole/websocket-tunnel")
  const client = new sdk.Client(tunnel)
  const session: Session = { client, asset }
  const handle = tunnel.oninstruction!
  tunnel.oninstruction = (opcode, args) => {
    handle(opcode, args)
    if (opcode === "mouse") session.position = "remote"
  }
  client.getDisplay().oncursor = canvas => {
    session.cursorImage = undefined
    if (!canvas.width || !canvas.height) return
    const pixels = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data
    if (pixels.some((value, i) => i % 4 === 3 && value > 0)) session.cursorImage = canvas
  }
  sessions.set(sessionId, session)
  try {
    await new Promise<void>((resolve, reject) => {
      const ended = (reason: string) => {
        reject(new Error(reason))
        void disconnect(sessionId)
      }
      signal.onabort = () => ended("timeout")
      tunnel.onerror = client.onerror = status => ended(classifyGuacamoleFailure(status))
      client.onstatechange = state => {
        if (state === sdk.Client.State.DISCONNECTED) ended("disconnected")
      }
      tunnel.onstatechange = state => {
        if (state === sdk.Tunnel.State.CLOSED) ended("disconnected")
      }
      client.onsync = () => {
        const display = client.getDisplay()
        display.flush(() => {
          if (display.getWidth() && display.getHeight()) resolve()
        })
      }
      client.connect(buildGuacamoleConnectData({
        ...auth, connectionID: asset.name, tunnelTicket, width, height, dpi: 96, audio: [], video: [],
      }))
    })
    signal.onabort = null
    client.onsync = null
    if (waitMs) await delay(waitMs)
    checkRegion(session, input.region)
    const result = captureResult(sessionId, input)
    session.idleTimer = scheduleDisconnect(sessionId)
    return result
  } catch (error) {
    await disconnect(sessionId)
    throw error
  }
}

function active(id: string) {
  const session = sessions.get(id)
  if (!session) throw new Error("Session unavailable")
  return session
}

function drawPointer(canvas: HTMLCanvasElement, session: Session, cursor: NonNullable<ReturnType<typeof info>["cursor"]>) {
  const ctx = canvas.getContext("2d")!
  ctx.translate(cursor.x, cursor.y)
  ctx.beginPath()
  ctx.arc(0, 0, 14, 0, 2 * Math.PI)
  ctx.lineWidth = 4
  ctx.strokeStyle = "white"
  ctx.stroke()
  ctx.lineWidth = 2
  ctx.strokeStyle = "#0064ed"
  ctx.stroke()
  if (cursor.shape === "embedded") return
  if (session.cursorImage) {
    const display = session.client.getDisplay()
    ctx.drawImage(session.cursorImage, -display.cursorHotspotX, -display.cursorHotspotY)
    return
  }
  const arrow = new Path2D("M0 0 L0 19 L5 14 L9 22 L13 20 L9 12 L16 12 Z")
  ctx.strokeStyle = "white"
  ctx.lineJoin = "round"
  ctx.stroke(arrow)
  ctx.fillStyle = "black"
  ctx.fill(arrow)
}

function scheduleDisconnect(id: string) {
  return window.setTimeout(() => void disconnect(id), idleMs)
}

async function screenshot(id: string, waitMs = 300, showCursor = true) {
  window.clearTimeout(active(id).idleTimer)
  await delay(waitMs)
  const session = active(id)
  session.idleTimer = scheduleDisconnect(id)
  const result = info(id, session)
  const { image } = encode(session, result.cursor, { format: "png", showCursor })
  return { ...result, image }
}

function keyCodes(chord: string) {
  const shortcut = parseShortcut(chord)
  if (!shortcut || !shortcut.keys.every(Number.isInteger)) throw new Error("Unsupported key")
  return shortcut.keys
}

function key(id: string, chord: string) {
  sendKeyCombination(active(id).client, keyCodes(chord))
}

function typeText(id: string, text: string) {
  const { client } = active(id)
  for (const char of text.replace(/\r\n?/g, "\n")) {
    const code = char.codePointAt(0)!
    const keysym = code === 10 ? 0xff0d : code === 9 ? 0xff09 : code <= 255 ? code : 0x01000000 | code
    sendKeyCombination(client, [keysym])
  }
}

type Point = { x: number; y: number }

type MouseInput = Point & {
  action: "move" | "click" | "double_click" | "drag" | "up" | "down"
  to?: Point
  button?: "left" | "right" | "middle"
  steps?: number
}

function checkMouse(session: Session, point: MouseInput) {
  const display = session.client.getDisplay()
  const outside = (p: Point) => p.x >= display.getWidth() || p.y >= display.getHeight()
  if (outside(point) || (point.to && outside(point.to))) throw new Error("Outside the screen")
  if (point.action === "drag" && !point.to) throw new Error("Drag requires a destination")
}

async function mouse(input: MouseInput & { sessionId: string }) {
  const { sessionId, x, y, action, to, button = "left", steps = 3 } = input
  const session = active(sessionId)
  checkMouse(session, input)
  const { client, asset } = session
  const state = new sdk.Mouse.State(x, y, false, false, false, false, false)
  const send = () => client.sendMouseState(state)
  session.position = "input"
  send()
  if (action === "move") return
  if (action === "drag" && to) {
    await delay(40)
    state[button] = true
    try {
      send()
      await delay(60)
      for (let step = 1; step <= 12; step++) {
        state.x = Math.round(x + (to.x - x) * step / 12)
        state.y = Math.round(y + (to.y - y) * step / 12)
        send()
        await delay(step === 12 ? 50 : 16)
      }
    } finally {
      state[button] = false
      send()
    }
    return
  }
  const reversed = asset.settings?.vnc?.wheelDirection === "reverse"
  const wheel = action === "up" || action === "down"
  const direction = (action === "up") !== reversed ? "up" : "down"
  const paceWheel = wheel && asset.protocol === "vnc"
  const pressed = wheel ? direction : button
  const count = wheel ? steps : action === "double_click" ? 2 : 1
  for (let i = 0; i < count; i++) {
    state[pressed] = true
    send()
    if (paceWheel) await delay(32)
    state[pressed] = false
    send()
    if (paceWheel) await delay(64)
    if (action === "double_click") await delay(50)
  }
}

type Screen = { sessionId: string; waitMs?: number; showCursor?: boolean }

type Region = Point & { width: number; height: number }
type Action = MouseInput | { action: "key"; key: string } | { action: "type"; text: string } | { action: "wait"; ms: number }
type CaptureOptions = {
  capture?: boolean
  waitMs?: number
  showCursor?: boolean
  format?: "jpeg" | "png" | "webp"
  quality?: number
  region?: Region
}

type Computer = CaptureOptions & {
  sessionId: string
  actions: Action[]
  waitFor?: "auto" | "none"
  timeoutMs?: number
}

function checkRegion(session: Session, region?: Region) {
  if (!region) return
  const display = session.client.getDisplay()
  if (region.x + region.width > display.getWidth() || region.y + region.height > display.getHeight()) {
    throw new Error("Outside the screen")
  }
}

function frame(session: Session, region?: Region) {
  checkRegion(session, region)
  const full = session.client.getDisplay().flatten()
  if (!region) return full
  const { x, y, width, height } = region
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  canvas.getContext("2d")!.drawImage(full, x, y, width, height, 0, 0, width, height)
  return canvas
}

function encode(session: Session, cursor: ReturnType<typeof info>["cursor"], options: CaptureOptions) {
  const { region, showCursor = true, format = "jpeg", quality = 85 } = options
  const canvas = frame(session, region)
  if (showCursor && cursor) {
    drawPointer(canvas, session, { ...cursor, x: cursor.x - (region?.x ?? 0), y: cursor.y - (region?.y ?? 0) })
  }
  const mimeType = "image/" + format
  const image = canvas.toDataURL(mimeType, quality / 100).split(",")[1]
  if (!image) throw new Error("Frame unavailable")
  return { image, mimeType }
}

function captureResult(sessionId: string, options: CaptureOptions) {
  const session = active(sessionId)
  const result = info(sessionId, session)
  if (options.capture === false) return result
  return { ...result, ...encode(session, result.cursor, options), region: options.region }
}

function pixels(canvas: HTMLCanvasElement) {
  const data = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data
  return new Uint32Array(data.buffer)
}

function differs(a: Uint32Array, b: Uint32Array) {
  if (a.length !== b.length) return true
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return true
  }
  return false
}

async function sendActions({ sessionId, actions }: Computer) {
  for (const step of actions) {
    active(sessionId)
    switch (step.action) {
      case "key":
        key(sessionId, step.key)
        break
      case "type":
        typeText(sessionId, step.text)
        break
      case "wait":
        await delay(step.ms)
        break
      default:
        await mouse({ ...step, sessionId })
    }
  }
}

async function observe(session: Session, input: Computer) {
  const { client } = session
  let previous = pixels(frame(session, input.region))
  let deadline = Infinity
  let changedAt: number | undefined
  let failure: unknown
  let pending = 0
  const onSync = () => {
    pending++
    client.getDisplay().flush(() => {
      if (client.onsync !== onSync || performance.now() >= deadline || failure) return
      pending--
      try {
        const current = pixels(frame(session, input.region))
        if (!differs(previous, current)) return
        previous = current
        changedAt = performance.now()
      } catch (error) {
        failure = error
      }
    })
  }
  client.onsync = onSync
  try {
    await sendActions(input)
    const sentAt = performance.now()
    deadline = sentAt + (input.timeoutMs ?? 1000)
    const quietMs = 80
    while (true) {
      if (failure) throw failure
      active(input.sessionId)
      const stableAt = pending || changedAt === undefined ? Infinity : Math.max(sentAt, changedAt) + quietMs
      const remaining = Math.min(stableAt, deadline) - performance.now()
      if (remaining <= 0) return { changed: changedAt !== undefined, timedOut: stableAt > deadline }
      await delay(Math.min(quietMs, Math.ceil(remaining)))
    }
  } finally {
    client.onsync = null
  }
}

async function computer(input: Computer) {
  const { sessionId, actions, capture = true, region, waitMs } = input
  const session = active(sessionId)
  checkRegion(session, region)
  let characters = 0
  for (const step of actions) {
    if (step.action === "type") characters += Array.from(step.text).length
    else if (step.action === "key") keyCodes(step.key)
    else if (step.action !== "wait") checkMouse(session, step)
  }
  if (characters > 2000) throw new Error("Text too long")

  const auto = input.waitFor === "auto" || (input.waitFor === undefined && actions.length > 0)
  let status: { changed: boolean | null; timedOut: boolean } = { changed: null, timedOut: false }
  if (capture && auto && waitMs === undefined) {
    status = await observe(session, input)
  } else {
    await sendActions(input)
    if (capture && waitMs) await delay(waitMs)
  }
  return { ...captureResult(sessionId, input), executed: actions.length, ...status }
}

async function duringInput<T>(id: string, send: () => Promise<T>) {
  const session = active(id)
  window.clearTimeout(session.idleTimer)
  try {
    return await send()
  } finally {
    if (sessions.has(id)) session.idleTimer = scheduleDisconnect(id)
  }
}

const operations = {
  computer: (input: Computer) => duringInput(input.sessionId, () => computer(input)),
  connect,
  list_sessions: listSessions,
  disconnect: ({ sessionId }: Screen) => disconnect(sessionId),
  screenshot: ({ sessionId, waitMs, showCursor }: Screen) => screenshot(sessionId, waitMs, showCursor),
  async mouse(input: Screen & MouseInput) {
    await duringInput(input.sessionId, () => mouse(input))
    return screenshot(input.sessionId, input.waitMs)
  },
  press_key({ sessionId, key: chord, waitMs }: Screen & { key: string }) {
    key(sessionId, chord)
    return screenshot(sessionId, waitMs)
  },
  type_text({ sessionId, text, waitMs }: Screen & { text: string }) {
    typeText(sessionId, text)
    return screenshot(sessionId, waitMs)
  },
}

async function run<K extends keyof typeof operations>(name: K, input: Parameters<typeof operations[K]>[0]) {
  try {
    const operation = operations[name] as (args: typeof input) => ReturnType<typeof operations[K]>
    const result = await operation(input)
    if ("image" in result) {
      const { image, ...info } = result
      return { data: info, image }
    }
    return { data: result }
  } catch (error) {
    const message = error instanceof Error ? error.message : ""
    const safe = /^(Disconnect a session first|Session unavailable|Frame unavailable|Text too long|Unsupported key|Outside the screen|Drag requires a destination|authentication|forbidden|dns|certificate|security|timeout|busy|conflict|upstream|disconnected)$/
    return { error: safe.test(message) ? message : "Remote operation failed. Check the asset or reconnect." }
  }
}

Object.assign(window, { remote: { initialize, run } })
