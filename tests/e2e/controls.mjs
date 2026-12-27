import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { setTimeout as delay } from "node:timers/promises"
import gifenc from "gifenc"
import { PNG } from "pngjs"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"

const base = "http://app:8080"
const url = new URL("/mcp", base)
const headers = { Authorization: "Bearer " + process.env.MCP_TOKEN }
const transport = new StreamableHTTPClientTransport(url, { requestInit: { headers } })
const client = new Client({ name: "remotex-e2e", version: "1" })

async function post(path, input, token) {
  const response = await fetch(base + path, {
    method: "POST",
    headers: token ? { Authorization: "Bearer " + token } : {},
    body: JSON.stringify(input),
  })
  assert.ok(response.ok, path + " " + response.status)
  return response.json()
}

const mode = process.argv[2]
const screens = "/artifacts/screens/" + mode
const credentials = { username: "e2e", password: "fixture-app-password" }
const { token } = await post("/api/auth/login", credentials)
const control = base + "/api/control"

async function request(path, method, input, jwt = token) {
  return fetch(control + path, {
    method,
    headers: { Authorization: "Bearer " + jwt, "Content-Type": "application/json" },
    body: JSON.stringify(input),
  })
}

async function api(name, { sessionId, ...input }) {
  const session = "/sessions/" + sessionId
  const routes = {
    list_assets: ["/assets", "GET"],
    list_sessions: ["/sessions", "GET"],
    connect: ["/sessions", "POST", input],
    screenshot: [session + "/screenshot", "POST", input],
    computer: [session + "/computer", "POST", input],
    mouse: [session + "/mouse", "POST", input],
    press_key: [session + "/key", "POST", input],
    type_text: [session + "/text", "POST", input],
    disconnect: [session, "DELETE"],
  }
  const response = await request(...routes[name])
  const result = await response.json()
  assert.ok(response.ok, name + " " + response.status + " " + result.error)
  if (result.image) result.image = { mimeType: result.mimeType ?? "image/png", data: result.image }
  return result
}

async function mcp(name, args) {
  const result = await client.callTool({ name, arguments: args })
  assert.ok(!result.isError, name + " " + result.content[0].text)
  const info = JSON.parse(result.content[0].text)
  if (name === "computer" || name === "connect") assert.equal(result.content.length, args.capture === false ? 1 : 2)
  if (result.content[1]) info.image = result.content[1]
  return info
}

function frame(gif, image, duration = 850) {
  assert.equal(image.mimeType, "image/png")
  const { width, height, data } = PNG.sync.read(Buffer.from(image.data, "base64"))
  assert.deepEqual([width, height], [960, 600])
  const palette = gifenc.quantize(data, 256)
  gif.writeFrame(gifenc.applyPalette(data, palette), width, height, { palette, delay: duration })
  return data
}

async function saveGif(gif, protocol) {
  gif.finish()
  await writeFile(screens + "/" + protocol + ".gif", gif.bytes())
}

function checkPointer(pixels, { x, y }, visible, local, width = 960) {
  let blue = 0
  let black = 0
  for (let dy = -16; dy <= 16; dy++) {
    for (let dx = -16; dx <= 16; dx++) {
      const i = ((y + dy) * width + x + dx) * 4
      if (pixels[i] === 0 && pixels[i + 1] === 100 && pixels[i + 2] === 237) blue++
      if (pixels[i] + pixels[i + 1] + pixels[i + 2] < 60) black++
    }
  }
  assert.equal(blue > 30, visible, "cursor ring")
  if (local) assert.equal(black > 30, visible, "local arrow")
}

async function waitForRemote(path, expected) {
  let actual
  for (let i = 0; i < 60; i++) {
    const response = await fetch("http://desktop:8000/" + path)
    if (response.ok) {
      actual = await response.json()
      if (Object.entries(expected).every(([key, value]) => actual[key] === value)) return actual
    }
    await delay(150)
  }
  assert.fail(path + ": " + JSON.stringify({ actual, expected }))
}

async function connect(protocol, token) {
  const asset = await post("/api/assets", {
    name: protocol + " controls", host: "desktop", protocol, credentialType: "password",
    username: protocol === "vnc" ? "" : "fixture",
    password: protocol === "vnc" ? "fixture" : "fixture-password",
  }, token)
  assert.ok((await call("list_assets", {})).some(item => item.id === asset.id))
  const { sessionId, image, mimeType } = await call("connect", { assetId: asset.id, width: 960, height: 600 })
  assert.equal(mimeType, "image/jpeg")
  assert.equal(image.mimeType, mimeType)
  assert.equal(Buffer.from(image.data, "base64").readUInt16BE(), 0xffd8)
  assert.ok((await call("list_sessions", {})).some(item => item.sessionId === sessionId && item.assetId === asset.id))
  return { sessionId, assetId: asset.id }
}

async function reconnectRDP(assetId) {
  const region = { x: 120, y: 80, width: 240, height: 60 }
  const variants = [{ capture: false }, { format: "png", region, showCursor: false }, { format: "webp", quality: 70, waitMs: 400 }]
  for (const [index, options] of variants.entries()) {
    const round = index + 1
    const first = await call("connect", { assetId, width: 960, height: 600, ...options })
    const { sessionId } = first
    if (options.capture === false) {
      assert.equal(first.image, undefined)
      assert.equal(first.mimeType, undefined)
    } else if (options.format === "png") {
      assert.equal(first.image.mimeType, "image/png")
      assert.deepEqual(first.region, region)
      const crop = PNG.sync.read(Buffer.from(first.image.data, "base64"))
      assert.deepEqual([crop.width, crop.height, first.width, first.height], [240, 60, 960, 600])
    } else {
      assert.equal(first.image.mimeType, "image/webp")
      assert.equal(Buffer.from(first.image.data, "base64").toString("ascii", 8, 12), "WEBP")
    }
    const point = { x: 120 + round * 20, y: 198 }
    const { image } = await call("mouse", { sessionId, action: "move", ...point })
    await waitForRemote("rdp/pointer", point)
    const { width, height } = PNG.sync.read(Buffer.from(image.data, "base64"))
    assert.deepEqual([width, height], [960, 600])
    assert.deepEqual(await call("disconnect", { sessionId }), { disconnected: true, revoked: true })
    assert.deepEqual(await call("list_sessions", {}), [])
    console.log(mode, "RDP reconnect", round, "passed")
  }
}

async function testComputer(protocol, sessionId) {
  const computer = (actions, options = {}) => call("computer", { sessionId, actions, ...options })
  const pointer = protocol + "/pointer"
  const move = { action: "move", x: 320, y: 254 }
  const invalid = [
    { actions: [move, { action: "click", x: 960, y: 1 }] },
    { actions: [move, { action: "key", key: "NotAKey" }] },
    { actions: [move], region: { x: 955, y: 0, width: 10, height: 10 } },
    { actions: [move, { action: "type", text: "a".repeat(2000) }, { action: "type", text: "z" }] },
    { actions: Array(13).fill(move) },
    { actions: [move, { action: "drag", x: 0, y: 0 }] },
    { actions: [move], format: "gif" },
  ]
  for (const args of invalid) {
    if (mode === "api") {
      assert.equal((await request("/sessions/" + sessionId + "/computer", "POST", args)).status, 400)
    } else {
      const failure = await client.callTool({ name: "computer", arguments: { sessionId, ...args } })
      assert.equal(failure.isError, true)
    }
  }
  const [session] = await call("list_sessions", {})
  assert.notEqual(session.cursor.x, move.x, "invalid batch must not send its first move")

  const receipt = await computer([move, { action: "down", x: 775, y: 218, steps: 2 }], { capture: false })
  assert.equal(receipt.executed, 2)
  assert.equal(receipt.image, undefined)
  assert.equal(receipt.changed, null)
  assert.equal(receipt.cursor.x, 775)

  const counts = await waitForRemote(pointer, { down: 6 })
  const doubles = [120, 260, 120].map(x => ({ action: "double_click", x, y: 197 }))
  await computer(doubles, { capture: false })
  await waitForRemote(pointer, {
    presses: counts.presses + 6, releases: counts.releases + 6, doubles: counts.doubles + 3,
  })

  const result = await computer([
    { action: "click", x: 280, y: 534 },
    { action: "key", key: "Ctrl+K" },
    { action: "type", text: "batch42" },
    { action: "wait", ms: 40 },
    { action: "key", key: "Enter" },
  ])
  assert.equal(result.executed, 5)
  assert.equal(result.image.mimeType, "image/jpeg")
  assert.equal(Buffer.from(result.image.data, "base64").readUInt16BE(), 0xffd8)
  await waitForRemote(pointer, { key: "Return", text: "batch42" })
  await writeFile(screens + "/" + protocol + "-computer.jpg", Buffer.from(result.image.data, "base64"))

  const region = { x: 680, y: 15, width: 250, height: 42 }
  const options = { format: "png", region }
  const before = await computer([], options)
  const after = await computer([move], { ...options, timeoutMs: 2000 })
  assert.equal(after.changed, true)
  assert.equal(after.timedOut, false)
  assert.deepEqual(after.region, region)
  assert.equal(after.image.mimeType, "image/png")
  assert.notEqual(before.image.data, after.image.data, "remote coordinate display should change outside the cursor overlay")
  await waitForRemote(pointer, { x: move.x, y: move.y })

  const crop = { x: 260, y: 232, width: 120, height: 56 }
  for (const showCursor of [true, false]) {
    const shot = await computer([], { region: crop, format: "png", showCursor, waitMs: 0 })
    const { width, height, data } = PNG.sync.read(Buffer.from(shot.image.data, "base64"))
    assert.deepEqual([width, height, shot.width, shot.height], [120, 56, 960, 600])
    checkPointer(data, { x: move.x - crop.x, y: move.y - crop.y }, showCursor, false, width)
  }
  const unchanged = await computer([], { format: "webp", quality: 75, waitFor: "auto", timeoutMs: 120, region: crop })
  assert.equal(unchanged.changed, false)
  assert.equal(unchanged.timedOut, true)
  assert.equal(unchanged.image.mimeType, "image/webp")
  assert.equal(Buffer.from(unchanged.image.data, "base64").toString("ascii", 8, 12), "WEBP")
  const tooSoon = await computer([
    { action: "move", x: 701, y: 325 }, { action: "wait", ms: 500 },
    move, { action: "wait", ms: 500 },
  ], { ...options, timeoutMs: 50 })
  assert.equal(tooSoon.changed, true, "detect intermediate changes even when the pointer returns to its start")
  assert.equal(tooSoon.timedOut, true, "50ms cannot cover an 80ms stability window")
  console.log(mode, protocol, "computer batch, preflight, receipt, auto wait, timeout and cropped cursor verified")
}

async function testWindowDrag(protocol, sessionId) {
  const gif = gifenc.GIFEncoder()
  const pointer = protocol + "/pointer"
  const press = key => call("press_key", { sessionId, key, waitMs: 500 })
  frame(gif, (await press("F8")).image)
  let { windowX, windowY } = await waitForRemote(pointer, { windowOpen: true })

  for (let i = 0; i <= 10; i++) {
    const x = windowX + 158
    const y = windowY - 11
    const dx = i < 10 ? 32 : -320
    const dy = i < 10 ? 10 : -100
    const to = { x: x + dx, y: y + dy }
    const { image } = await call("mouse", { sessionId, action: "drag", x, y, to })
    windowX += dx
    windowY += dy
    await waitForRemote(pointer, { windowX, windowY })
    frame(gif, image, i < 9 ? 140 : 800)
  }

  const x = windowX + 158
  const y = windowY - 11
  const batch = await call("computer", {
    sessionId, format: "png", actions: [{ action: "drag", x, y, to: { x: x + 80, y: y + 40 } }],
  })
  await waitForRemote(pointer, { windowX: windowX + 80, windowY: windowY + 40 })
  frame(gif, batch.image)
  frame(gif, (await press("Alt+F4")).image)
  await waitForRemote(pointer, { windowOpen: false })
  await saveGif(gif, protocol + "-window-drag")
  console.log(mode, protocol.toUpperCase(), "window moved 12 times and closed")
}

async function testDesktop(protocol, sessionId) {
  const gif = gifenc.GIFEncoder()
  const button = { x: 263, y: 197 }
  const start = { x: 150, y: 420 }
  const to = { x: 810, y: 420 }
  const blank = { x: 850, y: 534 }

  async function capture(name, point, showCursor = true) {
    const { image, cursor } = await call("screenshot", { sessionId, showCursor, waitMs: 750 })
    const pixels = frame(gif, image)
    if (point) {
      assert.equal(cursor.x, point.x)
      assert.equal(cursor.y, point.y)
      checkPointer(pixels, point, showCursor, cursor.shape === "local")
    }
    if (name) await writeFile(screens + "/" + protocol + "-" + name + ".png", Buffer.from(image.data, "base64"))
    return cursor
  }

  async function mouse(action, input, expected, name = action) {
    const point = input.to ?? { x: input.x, y: input.y }
    const { cursor } = await call("mouse", { sessionId, action, ...input, waitMs: 100 })
    assert.equal(cursor.x, point.x)
    assert.equal(cursor.y, point.y)
    const state = await waitForRemote(protocol + "/pointer", { ...point, ...expected })
    if (action === "drag") assert.deepEqual(state.start, [start.x, start.y])
    const shown = await capture(name, point)
    console.log(protocol, name, shown, expected)
    return shown
  }

  await waitForRemote(protocol + "/pointer", { presses: 0, releases: 0 })
  await capture()
  for (const x of [56, 105, 154, 203]) {
    const { image } = await call("mouse", { sessionId, action: "move", x, y: 250, waitMs: 100 })
    frame(gif, image, 140)
  }
  const hover = await mouse("move", button, { presses: 0, releases: 0, clicks: 0 })
  assert.equal(hover.shape, "remote")
  await mouse("click", button, { presses: 1, releases: 1, clicks: 1 })
  await mouse("double_click", { x: 120, y: 197 }, { presses: 3, releases: 3, clicks: 3, doubles: 1 })
  await mouse("click", { x: 400, y: 218, button: "right" }, { right: 1 }, "right")
  await mouse("click", { x: 532, y: 218, button: "middle" }, { middle: 1 }, "middle")
  await mouse("up", { x: 656, y: 218, steps: 2 }, { up: 2, down: 0 })
  await mouse("down", { x: 775, y: 218, steps: 4 }, { up: 2, down: 4 })
  await mouse("move", start, { presses: 3 }, "start")
  await mouse("drag", { ...start, to }, { presses: 4, releases: 4, clicks: 3, dropped: true })
  await capture("hidden", to, false)
  const cursor = await mouse("move", blank, { presses: 4 }, "cursor")
  if (protocol === "vnc") assert.equal(cursor.shape, "local")
  await capture("cursor-hidden", blank, false)
  const restored = await mouse("move", button, { presses: 4 }, "restored")
  assert.equal(restored.shape, "remote")

  async function keyboard(name, input, expected) {
    await call(name, { sessionId, ...input })
    await waitForRemote(protocol + "/pointer", expected)
    await capture()
    console.log(protocol, name, expected)
  }

  await call("mouse", { sessionId, action: "click", x: 280, y: 534 })
  await keyboard("type_text", { text: "RemoteX 42!" }, { text: "RemoteX 42!" })
  await keyboard("press_key", { key: "Backspace" }, { key: "BackSpace", text: "RemoteX 42" })
  await keyboard("press_key", { key: "Ctrl+K" }, { shortcut: "Ctrl+K", text: "" })
  await keyboard("type_text", { text: "ready" }, { text: "ready" })
  await keyboard("press_key", { key: "Enter" }, { key: "Return", text: "ready" })
  await saveGif(gif, protocol)
}

async function testSSH(sessionId) {
  const gif = gifenc.GIFEncoder()
  frame(gif, (await call("screenshot", { sessionId, waitMs: 4500 })).image)
  for (const text of ["echo RemoteX", " > /tmp/ssh-result"]) {
    frame(gif, (await call("type_text", { sessionId, text })).image)
  }
  frame(gif, (await call("press_key", { sessionId, key: "Enter" })).image)
  await waitForRemote("ssh/result", { text: "RemoteX\n" })
  const text = "echo ready >> /tmp/ssh-result\ncat /tmp/ssh-result\n"
  frame(gif, (await call("type_text", { sessionId, text, waitMs: 700 })).image, 1800)
  await waitForRemote("ssh/result", { text: "RemoteX\nready\n" })
  await saveGif(gif, "ssh")
  console.log("SSH command output verified")
}

const call = mode === "api" ? api : mcp
await mkdir(screens, { recursive: true })
assert.equal((await fetch("http://open-app:8080/mcp")).status, 404)
assert.equal((await fetch("http://open-app:8080/api/control/sessions")).status, 401)
assert.equal((await fetch(control + "/sessions")).status, 401)
if (mode === "api") {
  assert.equal((await fetch(url)).status, 404)
  assert.equal((await request("/sessions", "POST", { assetId: "0".repeat(32), auth: {} })).status, 400)
} else {
  assert.equal((await fetch(url)).status, 401)
  assert.equal((await fetch(url, { headers: { ...headers, Origin: base } })).status, 403)
  assert.equal((await fetch(url, { headers: { Authorization: "Bearer " + token } })).status, 401)
  assert.equal((await fetch(base + "/api/assets", { headers })).status, 401)
  assert.equal((await fetch(control + "/sessions", { headers })).status, 401)
  await client.connect(transport)
}

try {
  const other = await post("/api/auth/login", credentials)
  for (const protocol of ["ssh", "rdp", "vnc"]) {
    const { sessionId, assetId } = await connect(protocol, token)
    const path = "/sessions/" + sessionId
    assert.deepEqual(await (await request("/sessions", "GET", undefined, other.token)).json(), [])
    assert.equal((await request(path + "/screenshot", "POST", {}, other.token)).status, 404)
    assert.equal((await request(path + "/computer", "POST", { actions: [] }, other.token)).status, 404)
    if (protocol === "ssh") {
      await testSSH(sessionId)
      await delay(3800)
      assert.deepEqual(await call("list_sessions", {}), [], "SSH must expire after 3s idle")
      continue
    }
    if (mode === "api") {
      const move = { action: "move", x: 0, y: 0 }
      assert.equal((await request(path + "/mouse", "POST", { ...move, x: -1 })).status, 400)
      assert.equal((await request(path + "/mouse", "POST", { ...move, sessionId })).status, 400)
    }
    await testDesktop(protocol, sessionId)
    await testComputer(protocol, sessionId)
    await testWindowDrag(protocol, sessionId)
    assert.deepEqual(await call("disconnect", { sessionId }), { disconnected: true, revoked: true })
    if (protocol === "rdp") await reconnectRDP(assetId)
  }
  assert.deepEqual(await call("list_sessions", {}), [])
  assert.equal((await fetch(base + "/api/auth/session", {
    method: "DELETE", headers: { Authorization: "Bearer " + token },
  })).status, 204)
  assert.equal((await request("/sessions", "GET")).status, 401)
  console.log(mode, "controls passed")
} finally {
  if (mode === "mcp") {
    await transport.terminateSession()
    await client.close()
  }
}
