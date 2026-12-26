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

async function connect({ asset, auth, tunnelTicket, sessionId, width = 1280, height = 800 }: {
  asset: Asset; auth: GuacamoleAuthResponse; tunnelTicket?: string; sessionId: string; width?: number; height?: number
}) {
  if (sessions.size >= 8) throw new Error("Disconnect a session first")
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
    return await screenshot(sessionId, 300)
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
  const canvas = session.client.getDisplay().flatten()
  if (showCursor && result.cursor) drawPointer(canvas, session, result.cursor)
  const image = canvas.toDataURL("image/png").split(",")[1]
  if (!image) throw new Error("Frame unavailable")
  return { ...result, image }
}

function key(id: string, chord: string) {
  const shortcut = parseShortcut(chord)
  if (!shortcut || !shortcut.keys.every(Number.isInteger)) throw new Error("Unsupported key")
  sendKeyCombination(active(id).client, shortcut.keys)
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

async function mouse({ sessionId, x, y, action, to, button = "left", steps = 3 }: Point & {
  sessionId: string; action: string; to?: Point; button?: "left" | "right" | "middle"; steps?: number
}) {
  const session = active(sessionId)
  const { client, asset } = session
  const display = client.getDisplay()
  const outside = (point: Point) => point.x >= display.getWidth() || point.y >= display.getHeight()
  if (outside({ x, y }) || (to && outside(to))) throw new Error("Outside the screen")
  if (action === "drag" && !to) throw new Error("Drag requires a destination")
  const state = new sdk.Mouse.State(x, y, false, false, false, false, false)
  const send = () => client.sendMouseState(state)
  session.position = "input"
  send()
  if (action === "move") return
  if (action === "drag" && to) {
    window.clearTimeout(session.idleTimer)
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
      if (sessions.has(sessionId)) session.idleTimer = scheduleDisconnect(sessionId)
      state[button] = false
      send()
    }
    return
  }
  const reversed = asset.settings?.vnc?.wheelDirection === "reverse"
  const wheel = action === "up" || action === "down"
  const direction = (action === "up") !== reversed ? "up" : "down"
  const pressed = wheel ? direction : button
  const count = wheel ? steps : action === "double_click" ? 2 : 1
  for (let i = 0; i < count; i++) {
    state[pressed] = true
    send()
    state[pressed] = false
    send()
  }
}

type Screen = { sessionId: string; waitMs?: number; showCursor?: boolean }

const operations = {
  connect,
  list_sessions: listSessions,
  disconnect: ({ sessionId }: Screen) => disconnect(sessionId),
  screenshot: ({ sessionId, waitMs, showCursor }: Screen) => screenshot(sessionId, waitMs, showCursor),
  async mouse(input: Screen & Parameters<typeof mouse>[0]) {
    await mouse(input)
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
    const safe = /^(Disconnect a session first|Session unavailable|Frame unavailable|Unsupported key|Outside the screen|Drag requires a destination|authentication|forbidden|dns|certificate|security|timeout|busy|conflict|upstream|disconnected)$/
    return { error: safe.test(message) ? message : "Remote operation failed. Check the asset or reconnect." }
  }
}

Object.assign(window, { remote: { initialize, run } })
