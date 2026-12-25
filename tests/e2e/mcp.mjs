import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { setTimeout as delay } from "node:timers/promises"
import { chromium } from "@playwright/test"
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

async function call(name, args) {
  const result = await client.callTool({ name, arguments: args })
  assert.ok(!result.isError, name + " " + result.content[0].text)
  const info = JSON.parse(result.content[0].text)
  if (result.content[1]) info.image = result.content[1]
  return info
}

async function capture(page, sessionId, filename, point, showCursor = true) {
  const { image, cursor } = await call("screenshot", { sessionId, showCursor, waitMs: 1000 })
  assert.equal(image.mimeType, "image/png")
  await writeFile("/artifacts/screens/" + filename + ".png", Buffer.from(image.data, "base64"))
  assert.equal(cursor.x, point.x)
  assert.equal(cursor.y, point.y)
  const ring = await page.evaluate(async ({ data, x, y }) => {
    const img = new Image()
    img.src = "data:image/png;base64," + data
    await img.decode()
    if (img.width !== 960 || img.height !== 600) throw new Error("Unexpected desktop size")
    const ctx = new OffscreenCanvas(32, 32).getContext("2d")
    ctx.drawImage(img, 16 - x, 16 - y)
    const pixels = ctx.getImageData(0, 0, 32, 32).data
    let blue = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === 0 && pixels[i + 1] === 100 && pixels[i + 2] === 237) blue++
    }
    return blue > 30
  }, { data: image.data, ...point })
  assert.equal(ring, showCursor, filename + " cursor overlay")
}

async function desktop(protocol, expected) {
  let actual
  for (let i = 0; i < 60; i++) {
    const response = await fetch("http://desktop:8000/" + protocol + "/pointer")
    if (response.ok) {
      actual = await response.json()
      if (Object.entries(expected).every(([key, value]) => actual[key] === value)) return actual
    }
    await delay(150)
  }
  assert.fail(protocol + " desktop: " + JSON.stringify({ actual, expected }))
}

async function testPointer(protocol, token, page) {
  const asset = await post("/api/assets", {
    name: protocol + " pointer", host: "desktop", protocol, credentialType: "password",
    username: protocol === "vnc" ? "" : "fixture",
    password: protocol === "vnc" ? "fixture" : "fixture-password",
  }, token)
  assert.ok((await call("list_assets", {})).some(item => item.id === asset.id))
  const { sessionId } = await call("connect", { assetId: asset.id, width: 960, height: 600 })
  try {
    await desktop(protocol, { presses: 0, releases: 0 })
    const button = { x: 263, y: 197 }
    const to = { x: 810, y: 420 }
    for (const [action, point, presses] of [["move", button, 0], ["click", button, 1], ["drag", to, 2]]) {
      const input = action === "drag" ? { x: 150, y: 420, to } : button
      const { cursor } = await call("mouse", { sessionId, action, ...input, waitMs: 100 })
      assert.equal(cursor.x, point.x)
      assert.equal(cursor.y, point.y)
      const state = await desktop(protocol, {
        ...point, presses, releases: presses, clicks: presses ? 1 : 0, dropped: action === "drag",
      })
      await capture(page, sessionId, protocol + "-" + action, point)
      console.log(protocol, action, cursor, state)
      if (action === "drag") assert.deepEqual(state.start, [150, 420])
    }
    await capture(page, sessionId, protocol + "-hidden", to, false)
  } finally {
    assert.deepEqual(await call("disconnect", { sessionId }), { disconnected: true, revoked: true })
  }
}

await mkdir("/artifacts/screens", { recursive: true })
assert.equal((await fetch("http://open-app:8080/mcp")).status, 404)
assert.equal((await fetch(url)).status, 401)
assert.equal((await fetch(url, { headers: { ...headers, Origin: base } })).status, 403)
await client.connect(transport)
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  const { token } = await post("/api/auth/login", { username: "e2e", password: "fixture-app-password" })
  assert.equal((await fetch(url, { headers: { Authorization: "Bearer " + token } })).status, 401)
  assert.equal((await fetch(base + "/api/assets", { headers })).status, 401)
  for (const protocol of ["rdp", "vnc"]) await testPointer(protocol, token, page)
  assert.deepEqual(await call("list_sessions", {}), [])
} finally {
  await browser.close()
  await transport.terminateSession()
  await client.close()
}
