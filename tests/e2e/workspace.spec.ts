import { randomUUID } from "node:crypto"
import { expect, test, type APIRequestContext, type Page } from "@playwright/test"

const login = { username: "e2e", password: "fixture-app-password" }
const desktop = "http://desktop:8000"
const protocols = {
  ssh: { port: 22, username: "fixture", password: "fixture-password" },
  vnc: { port: 5900, username: "", password: "fixture" },
  rdp: { port: 3389, username: "fixture", password: "fixture-password" },
} as const
type Protocol = keyof typeof protocols

function fixtureAsset(protocol: Protocol, password: string = protocols[protocol].password) {
  return {
    ...protocols[protocol],
    password,
    protocol,
    name: `${protocol.toUpperCase()} fixture ${randomUUID().slice(0, 8)}`,
    group: "E2E fixtures",
    host: "desktop",
    credentialType: "password",
    settings: protocol === "vnc" ? {
      vnc: { encodings: "tight", colorDepth: 16, cursor: "remote", wheelDirection: "reverse", clipboardEncoding: "UTF-8" },
    } : {},
  }
}

async function apiSession(request: APIRequestContext) {
  const response = await request.post("/api/auth/login", { data: login })
  expect(response.status()).toBe(200)
  const { token } = await response.json()
  return { Authorization: `Bearer ${token}` }
}

async function createAsset(request: APIRequestContext, headers: Record<string, string>, data: ReturnType<typeof fixtureAsset>) {
  const response = await request.post("/api/assets", { headers, data })
  expect(response.status(), await response.text()).toBe(201)
  const asset = await response.json()
  expect(asset).not.toHaveProperty("password")
  expect(asset.credentialConfigured).toBe(true)
  return asset.id as string
}

async function signIn(page: Page, url = "/") {
  await page.goto(url)
  const username = page.getByLabel("Username")
  await expect(username).toBeVisible()
  await username.fill(login.username)
  await page.getByLabel("Password", { exact: true }).fill(login.password)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible()
}

function assetButton(page: Page, name: string) {
  return page.locator("#asset-sidebar").getByRole("button", { name, exact: false })
}

function clipboardButton(page: Page) {
  return page.getByRole("button", { name: "Clipboard", exact: true })
}

async function expectConnected(page: Page, name: string) {
  await expect(page.getByRole("tab", { name, exact: false })).toHaveAttribute("aria-selected", "true")
  await expect(clipboardButton(page)).toBeEnabled()
  await expect(page.getByRole("tabpanel").locator("canvas").first()).toBeVisible()
}

async function connectFixture(page: Page, request: APIRequestContext, asset: ReturnType<typeof fixtureAsset>) {
  const connections = async () => (await (await request.get(`${desktop}/rdp`)).json()).accepted
  const before = asset.protocol === "rdp" ? await connections() : undefined
  await assetButton(page, asset.name).dblclick()
  await expectConnected(page, asset.name)
  if (before !== undefined) await expect.poll(connections).toBeGreaterThan(before)
}

function watchTunnels(page: Page) {
  const frames: string[] = []
  let opened = 0
  let closed = 0
  page.on("websocket", (socket) => {
    if (!new URL(socket.url()).pathname.endsWith("/websocket-tunnel")) return
    opened++
    socket.on("framesent", ({ payload }) => frames.push(payload.toString()))
    socket.on("close", () => { closed++ })
  })
  return { frames, opened: () => opened, closed: () => closed }
}

test("password login, server-side revocation, and anonymous mode", async ({ page, request, playwright }) => {
  expect((await request.get("/api/assets")).status()).toBe(401)
  await page.goto("/")
  await page.getByLabel("Username").fill(login.username)
  await page.getByLabel("Password", { exact: true }).fill("incorrect")
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByRole("alert")).toHaveText("Incorrect username or password")
  await page.getByLabel("Password", { exact: true }).fill(login.password)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible()

  const token = await page.evaluate(() => sessionStorage.getItem("awsl-remotex.jwt"))
  expect(token?.split(".")).toHaveLength(3)
  expect(await page.context().cookies()).toEqual([])
  const headers = { Authorization: `Bearer ${token}` }
  const status = await (await request.get("/api/auth/status", { headers })).json()
  expect(status).toMatchObject({ authenticated: true, required: true, password: true, oidcProviders: [] })
  expect(status.sessionExpiresInMs).toBeGreaterThan(0)

  expect((await request.delete("/api/auth/session", { headers })).status()).toBe(204)
  expect((await request.get("/api/assets", { headers })).status()).toBe(401)
  const addAsset = page.getByRole("main").getByRole("button", { name: "Add asset" })
  await addAsset.click()
  const dialog = page.getByRole("dialog")
  await dialog.getByLabel("Name", { exact: true }).fill("revoked session")
  await dialog.getByLabel("Host", { exact: true }).fill("desktop")
  await dialog.getByRole("button", { name: "Add asset" }).click()
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible()
  expect(await page.evaluate(() => sessionStorage.getItem("awsl-remotex.jwt"))).toBeNull()

  const anonymous = await playwright.request.newContext({ baseURL: "http://open-app:8080" })
  try {
    const response = await anonymous.get("/api/auth/status")
    expect(await response.json()).toMatchObject({ required: false, authenticated: true })
    expect((await anonymous.get("/api/assets")).status()).toBe(200)
    expect((await anonymous.post("/api/auth/tunnel")).status()).toBe(204)
  } finally {
    await anonymous.dispose()
  }
})

test("Access proxy cookie reaches the API and Guacamole without replacing the RemoteX JWT", async ({ page, request }) => {
  const app = "https://access.remotex.test"
  const headers = await apiSession(request)
  const asset = fixtureAsset("ssh")
  const id = await createAsset(request, headers, asset)

  try {
    await signIn(page, app)
    await expect(page).toHaveURL(`${app}/`)
    const cookies = await page.context().cookies(app)
    expect(cookies.map(({ name }) => name)).toEqual(["CF_Authorization"])
    expect(await page.evaluate(() => sessionStorage.getItem("awsl-remotex.jwt")?.split(".").length)).toBe(3)

    await assetButton(page, asset.name).dblclick()
    await expectConnected(page, asset.name)

    await page.getByRole("button", { name: "Sign out" }).click()
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible()
    expect(await page.context().cookies(app)).toEqual(cookies)
  } finally {
    await request.delete(`/api/assets/${id}`, { headers })
  }
})

test("password login and API authentication work with both OIDC providers enabled", async ({ page, request }) => {
  const app = "https://oidc.remotex.test"
  expect((await request.get(`${app}/api/assets`, { headers: { Authorization: "Bearer invalid-token" } })).status()).toBe(401)
  expect((await request.get(`${app}/guacamole/api/session/data`)).status()).toBe(401)
  expect((await request.post(`${app}/api/auth/oidc/start`, { data: { provider: "unconfigured" } })).status()).toBe(404)
  expect((await request.post(`${app}/api/auth/oidc/exchange`, {
    data: { provider: "tinyauth", callbackUrl: `${app}/auth/callback/work`, code: "fixture", verifier: "fixture", nonce: "fixture" },
  })).status()).toBe(400)
  await signIn(page, app)
})

for (const [name, clientId, callback] of [
  ["Tinyauth", "remotex-e2e", "/auth/callback/tinyauth"],
  ["Work SSO", "remotex-work-e2e", "/auth/callback/work"],
]) {
  test(`${name} OIDC signs in and issues a cookie-free RemoteX JWT`, async ({ page, request, context }) => {
    const app = "https://oidc.remotex.test"
    const issuer = "https://auth.remotex.test"
    expect((await request.get(`${app}/api/assets`)).status()).toBe(401)
    await page.goto(app)
    await expect(page.getByLabel("Username")).toBeVisible()
    await expect(page.getByRole("button", { name: "Sign in with Tinyauth", exact: true })).toBeVisible()
    await expect(page.getByRole("button", { name: "Sign in with Work SSO", exact: true })).toBeVisible()
    const authorization = (target: Page) => target.waitForRequest((request) => {
      const url = new URL(request.url())
      return url.origin === issuer && url.searchParams.get("client_id") === clientId &&
        url.searchParams.get("redirect_uri") === `${app}${callback}`
    })
    const first = authorization(page)
    await page.getByRole("button", { name: `Sign in with ${name}`, exact: true }).click()
    await first
    await expect(page).toHaveURL((url) => url.origin === issuer)
    await page.getByLabel("Username").fill(login.username)
    await page.getByLabel("Password", { exact: true }).fill("fixture-oidc-password")
    await page.getByRole("button", { name: "Login", exact: true }).click()
    const authorize = page.getByRole("button", { name: "Authorize", exact: true }).and(page.locator("button:enabled"))
    const signOut = page.getByRole("button", { name: "Sign out" })
    await expect(authorize.or(signOut)).toBeVisible()
    if (await authorize.isVisible()) await authorize.click()
    await expect(page).toHaveURL(`${app}/`)
    await expect(signOut).toBeVisible()

    const token = await page.evaluate(() => sessionStorage.getItem("awsl-remotex.jwt"))
    expect(token?.split(".")).toHaveLength(3)
    expect(await page.context().cookies(app)).toEqual([])
    const headers = { Authorization: `Bearer ${token}` }
    expect(await (await request.get(`${app}/api/auth/status`, { headers })).json()).toMatchObject({ required: true, authenticated: true, password: true })

    expect((await request.delete(`${app}/api/auth/session`, { headers })).status()).toBe(204)
    const next = authorization(page)
    await page.goto(`${app}/?workspace=1#remote`)
    await next
    await expect(authorize.or(signOut)).toBeVisible()
    if (await authorize.isVisible()) await authorize.click()
    await expect(page).toHaveURL(`${app}/?workspace=1#remote`)
    await expect(signOut).toBeVisible()
    const renewed = await page.evaluate(() => sessionStorage.getItem("awsl-remotex.jwt"))
    expect(renewed).toBeTruthy()
    expect(renewed).not.toBe(token)
    await page.close()
    const reopened = await context.newPage()
    const resume = authorization(reopened)
    await reopened.goto(app)
    await resume
    const consent = reopened.getByRole("button", { name: "Authorize", exact: true }).and(reopened.locator("button:enabled"))
    const logout = reopened.getByRole("button", { name: "Sign out" })
    await expect(consent.or(logout)).toBeVisible()
    if (await consent.isVisible()) await consent.click()
    await expect(logout).toBeVisible()
    const fresh = await reopened.evaluate(() => sessionStorage.getItem("awsl-remotex.jwt"))
    expect(fresh).toBeTruthy()
    expect(fresh).not.toBe(renewed)
    headers.Authorization = `Bearer ${fresh}`
    await logout.click()
    await expect(reopened.getByRole("button", { name: "Sign in", exact: true })).toBeVisible()
    await reopened.close()
    const signedOut = await context.newPage()
    await signedOut.goto(app)
    await expect(signedOut.getByLabel("Username")).toBeVisible()
    await expect.poll(async () => (await request.get(`${app}/api/assets`, { headers })).status()).toBe(401)
  })
}

test("a verified proxy JWT signs in automatically on the same server as Tinyauth OIDC", async ({ page, request }) => {
  const app = "https://proxy-jwt.remotex.test"
  expect((await request.get(`${app}/api/assets`)).status()).toBe(401)
  const exchange = page.waitForResponse((response) =>
    response.url() === `${app}/api/auth/session` && response.request().method() === "POST",
  )
  await page.goto(app)
  expect((await exchange).status()).toBe(200)
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toHaveCount(0)

  const token = await page.evaluate(() => sessionStorage.getItem("awsl-remotex.jwt"))
  expect(token?.split(".")).toHaveLength(3)
  const headers = { Authorization: `Bearer ${token}` }
  const asset = fixtureAsset("ssh")
  const created = await request.post(`${app}/api/assets`, { headers, data: asset })
  expect(created.status(), await created.text()).toBe(201)
  const { id } = await created.json()
  try {
    const internal = await request.get("https://oidc.remotex.test/api/assets", { headers })
    expect(internal.status()).toBe(200)
    expect(await internal.json()).toContainEqual(expect.objectContaining({ id }))

    await page.reload()
    await expect(assetButton(page, asset.name)).toBeVisible()
    expect((await request.delete(`${app}/api/auth/session`, { headers })).status()).toBe(204)
    const renewal = page.waitForResponse((response) =>
      response.url() === `${app}/api/auth/session` && response.request().method() === "POST",
    )
    await assetButton(page, asset.name).dblclick()
    expect((await renewal).status()).toBe(200)
    await expectConnected(page, asset.name)
    const renewed = await page.evaluate(() => sessionStorage.getItem("awsl-remotex.jwt"))
    expect(renewed).not.toBe(token)
    headers.Authorization = `Bearer ${renewed}`
  } finally {
    await request.delete(`${app}/api/assets/${id}`, { headers })
  }
  await page.getByRole("button", { name: "Sign out" }).click()
  const signInButton = page.getByRole("button", { name: "Sign in", exact: true })
  await expect(signInButton).toBeVisible()
  await page.reload()
  await expect(signInButton).toBeVisible()
  await signInButton.click()
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible()
})

test("asset CRUD, connection probe, sidebar, theme, and settings", async ({ page, request }) => {
  const headers = await apiSession(request)
  const asset = fixtureAsset("ssh")
  let id: string | undefined
  try {
    await signIn(page)
    await page.locator("#asset-sidebar").getByRole("button", { name: "Add asset" }).click()
    const dialog = page.getByRole("dialog")
    await dialog.getByLabel("Name", { exact: true }).fill(asset.name)
    await dialog.getByLabel("Group", { exact: true }).fill(asset.group)
    await dialog.getByLabel("Host", { exact: true }).fill("missing.invalid")
    await dialog.getByLabel("Username", { exact: true }).fill(asset.username)
    await dialog.getByRole("button", { name: "Saved password" }).click()
    await dialog.getByLabel("Connection password").fill(asset.password)
    await dialog.getByRole("button", { name: "Test connection" }).click()
    await expect(dialog.getByRole("status")).toContainText("Connection failed")
    await dialog.getByLabel("Host", { exact: true }).fill(asset.host)
    await expect(dialog.getByRole("status")).toBeEmpty()
    await dialog.getByRole("button", { name: "Test connection" }).click()
    await expect(dialog.getByRole("status")).toContainText("Connected in")
    const created = page.waitForResponse((response) => response.url().endsWith("/api/assets") && response.request().method() === "POST")
    await dialog.getByRole("button", { name: "Add asset" }).click()
    const response = await created
    expect(response.status()).toBe(201)
    id = (await response.json()).id

    const filter = page.getByRole("textbox", { name: "Filter connections…" })
    await filter.fill("no matching fixture")
    await expect(assetButton(page, asset.name)).toHaveCount(0)
    await page.getByRole("button", { name: "Clear filter" }).click()
    await expect(filter).toHaveValue("")
    await expect(assetButton(page, asset.name)).toBeVisible()
    const toggle = page.locator('header button[aria-controls="asset-sidebar"]')
    await toggle.click()
    await expect(toggle).toHaveAttribute("aria-expanded", "false")
    await toggle.click()
    await expect(toggle).toHaveAttribute("aria-expanded", "true")
    const ref = assetButton(page, asset.name).locator("..")
    await ref.getByRole("button", { name: "Edit asset" }).click()
    const renamed = `${asset.name} renamed`
    await dialog.getByLabel("Name", { exact: true }).fill(renamed)
    await dialog.getByRole("button", { name: "Save changes" }).click()
    await expect(assetButton(page, renamed)).toBeVisible()
    await page.getByRole("combobox", { name: "Theme" }).click()
    await page.getByRole("option", { name: "Light" }).click()
    await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute("content", "light")
    await page.reload()
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light")

    await assetButton(page, renamed).dblclick()
    await expectConnected(page, renamed)
    await assetButton(page, renamed).locator("..").getByRole("button", { name: "Edit asset" }).click()
    page.once("dialog", (confirmation) => confirmation.accept())
    await dialog.getByRole("button", { name: "Delete asset" }).click()
    await expect(assetButton(page, renamed)).toHaveCount(0)
    await expect(page.getByRole("tablist")).toHaveCount(0)
    await expect(page.getByRole("heading", { name: "Add your first host" })).toBeVisible()
  } finally {
    if (id) await request.delete(`/api/assets/${id}`, { headers })
  }
})

for (const protocol of ["ssh", "vnc", "rdp"] as const) {
  test(`${protocol.toUpperCase()} connects, renders, sends input, resizes, and reconnects`, async ({ page, request }) => {
    const headers = await apiSession(request)
    const asset = fixtureAsset(protocol)
    const id = await createAsset(request, headers, asset)
    const tunnels = watchTunnels(page)
    try {
      await signIn(page)
      if (protocol === "vnc") {
        await assetButton(page, asset.name).locator("..").getByRole("button", { name: "Edit asset" }).click()
        const dialog = page.getByRole("dialog")
        await expect(dialog.getByRole("checkbox", { name: /Use custom VNC parameters/ })).toBeChecked()
        for (const value of ["Tight JPEG", "16-bit", "Server-rendered", "Reverse", "UTF-8"]) {
          await expect(dialog.getByRole("combobox").filter({ hasText: value })).toBeVisible()
        }
        await dialog.getByRole("button", { name: "Cancel" }).click()
      }
      await connectFixture(page, request, asset)
      await page.getByRole("tabpanel").locator("textarea").focus()
      const beforeKey = tunnels.frames.length
      await page.keyboard.press("a")
      await expect.poll(() => tunnels.frames.slice(beforeKey).some((frame) => frame.includes("3.key"))).toBe(true)

      await clipboardButton(page).click()
      const dialog = page.getByRole("dialog", { name: "Clipboard" })
      const beforeClipboard = tunnels.frames.length
      const text = `RemoteX ${randomUUID()}`
      await dialog.getByRole("textbox", { name: "Clipboard" }).fill(text)
      await expect.poll(() => tunnels.frames.slice(beforeClipboard).some((frame) => frame.includes("9.clipboard"))).toBe(true)
      await dialog.getByRole("button", { name: "Close" }).click()
      if (protocol === "rdp") {
        await expect.poll(async () => (await request.get(`${desktop}/rdp/clipboard`)).text()).toBe(text)
      }

      const beforeResize = tunnels.frames.length
      const canvas = page.getByRole("tabpanel").locator("canvas").first()
      const originalWidth = await canvas.evaluate((element: HTMLCanvasElement) => element.width)
      await page.setViewportSize({ width: 1180, height: 760 })
      await expect.poll(() => tunnels.frames.slice(beforeResize).some((frame) => frame.includes("4.size"))).toBe(true)
      if (protocol === "rdp") {
        await expect.poll(() => canvas.evaluate((element: HTMLCanvasElement) => element.width)).toBeLessThan(originalWidth)
      }

      await page.getByRole("button", { name: "Reconnect" }).click()
      await expect.poll(tunnels.opened).toBe(2)
      await expectConnected(page, asset.name)
      await page.getByRole("button", { name: "Sign out" }).click()
      await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible()
      await expect.poll(tunnels.closed).toBe(2)
    } finally {
      await request.delete(`/api/assets/${id}`, { headers })
    }
  })
}

test("RDP connection probe reports reachability without verifying a rejected password", async ({ page, request }) => {
  const headers = await apiSession(request)
  const asset = fixtureAsset("rdp", "wrong")
  const id = await createAsset(request, headers, asset)
  try {
    const { failed } = await (await request.get(`${desktop}/rdp`)).json()
    await signIn(page)
    await assetButton(page, asset.name).locator("..").getByRole("button", { name: "Edit asset" }).click()
    const dialog = page.getByRole("dialog")
    const probed = page.waitForResponse((response) => response.url().endsWith("/api/assets/test"))
    await dialog.getByRole("button", { name: "Test connection" }).click()
    expect(await (await probed).json()).toMatchObject({ reachable: true, loginUnverified: true })
    await expect(dialog.getByRole("status")).toContainText("Open a session to verify sign-in")
    await expect.poll(async () => (await (await request.get(`${desktop}/rdp`)).json()).failed).toBe(failed + 1)
    await dialog.getByLabel("Connection password").fill(protocols.rdp.password)
    await expect(dialog.getByRole("status")).toBeEmpty()

    const saved = await request.post(`/api/assets/${id}/test`, { headers })
    expect(await saved.json()).toMatchObject({ reachable: true, loginUnverified: true })
    await expect.poll(async () => (await (await request.get(`${desktop}/rdp`)).json()).failed).toBe(failed + 2)
  } finally {
    await request.delete(`/api/assets/${id}`, { headers })
  }
})

for (const protocol of ["vnc", "rdp"] as const) {
  test(`${protocol.toUpperCase()} handles invalid credentials and recovers after updating them`, async ({ page, request }) => {
    const headers = await apiSession(request)
    const asset = fixtureAsset(protocol, "wrong")
    const id = await createAsset(request, headers, asset)
    try {
      await signIn(page)
      const rdpBefore = protocol === "rdp" ? await (await request.get(`${desktop}/rdp`)).json() : undefined
      await assetButton(page, asset.name).dblclick()
      const failure = page.getByRole("alertdialog")
      if (rdpBefore) {
        await expect.poll(async () => (await request.get(`${desktop}/rdp`)).json()).toEqual({ ...rdpBefore, failed: rdpBefore.failed + 1 })
      } else {
        await expect(failure).toBeVisible()
        await expect(clipboardButton(page)).toBeDisabled()
      }

      await assetButton(page, asset.name).locator("..").getByRole("button", { name: "Edit asset" }).click()
      const dialog = page.getByRole("dialog")
      await dialog.getByLabel("Connection password").fill(protocols[protocol].password)
      await dialog.getByRole("button", { name: "Save changes" }).click()
      await expect(dialog).toBeHidden()
      const toolbar = page.getByRole("main")
      await (rdpBefore ? toolbar : failure).getByRole("button", { name: "Reconnect" }).click()
      await expectConnected(page, asset.name)
      if (rdpBefore) {
        await expect.poll(async () => (await request.get(`${desktop}/rdp`)).json()).toEqual({ failed: rdpBefore.failed + 1, accepted: rdpBefore.accepted + 1 })
      }
    } finally {
      await request.delete(`/api/assets/${id}`, { headers })
    }
  })
}

for (const protocol of ["vnc", "rdp"] as const) {
  test(`${protocol.toUpperCase()} exchanges clipboard text with the X11 desktop`, async ({ page, request }) => {
    const headers = await apiSession(request)
    const asset = fixtureAsset(protocol)
    if (protocol === "vnc") asset.settings = {}
    const id = await createAsset(request, headers, asset)
    const clipboardURL = `${desktop}/${protocol}/clipboard`
    try {
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"])
      await signIn(page)
      await connectFixture(page, request, asset)
      await clipboardButton(page).click()
      const editor = page.getByRole("dialog", { name: "Clipboard" }).getByRole("textbox", { name: "Clipboard" })
      const localText = `browser ${randomUUID()}`
      await editor.fill(localText)
      await expect.poll(async () => (await request.get(clipboardURL)).text()).toBe(localText)

      const remoteText = `desktop ${randomUUID()}`
      await expect.poll(async () => (await request.put(clipboardURL, { data: remoteText })).status()).toBe(204)
      await expect.poll(async () => (await request.get(clipboardURL)).text()).toBe(remoteText)
      await expect(editor).toHaveValue(remoteText, { timeout: 25_000 })
    } finally {
      await request.delete(`/api/assets/${id}`, { headers })
    }
  })
}

test("VNC and RDP tabs keep their sessions when switching or closing a tab", async ({ page, request }) => {
  const headers = await apiSession(request)
  const vnc = fixtureAsset("vnc")
  const rdp = fixtureAsset("rdp")
  const ids: string[] = []
  const tunnels = watchTunnels(page)
  try {
    ids.push(await createAsset(request, headers, vnc))
    ids.push(await createAsset(request, headers, rdp))
    await signIn(page)
    await assetButton(page, vnc.name).dblclick()
    await expectConnected(page, vnc.name)
    await assetButton(page, rdp.name).dblclick()
    await expectConnected(page, rdp.name)

    await page.getByRole("tab", { name: vnc.name }).click()
    await expectConnected(page, vnc.name)
    expect(tunnels.opened()).toBe(2)
    expect(tunnels.closed()).toBe(0)
    await page.getByRole("button", { name: `Close ${rdp.name}`, exact: true }).click()
    await expect.poll(tunnels.closed).toBe(1)
    await expectConnected(page, vnc.name)
    await page.getByRole("button", { name: "Fullscreen", exact: true }).click()
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.tagName)).toBe("MAIN")
    await page.getByRole("button", { name: "Disconnect", exact: true }).click()
    await expect.poll(tunnels.closed).toBe(2)
    await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true)
    await expect(page.getByRole("button", { name: "Connect", exact: true })).toBeVisible()
  } finally {
    for (const id of ids) await request.delete(`/api/assets/${id}`, { headers })
  }
})

test("reloading or closing an older window keeps the latest workspace available", async ({ page, context, request }) => {
  const headers = await apiSession(request)
  const first = fixtureAsset("ssh")
  const second = fixtureAsset("ssh")
  const ids: string[] = []
  try {
    ids.push(await createAsset(request, headers, first))
    ids.push(await createAsset(request, headers, second))
    await signIn(page)
    await assetButton(page, first.name).dblclick()
    await expectConnected(page, first.name)
    const other = await context.newPage()
    await signIn(other)
    await expectConnected(other, first.name)
    await assetButton(other, second.name).dblclick()
    await expectConnected(other, second.name)
    await page.reload()
    await expectConnected(page, first.name)
    await expect(page.getByRole("tab")).toHaveCount(1)
    await page.close()
    const fresh = await context.newPage()
    await signIn(fresh)
    await expectConnected(fresh, second.name)
    await expect(fresh.getByRole("tab")).toHaveCount(2)
  } finally {
    for (const id of ids) await request.delete(`/api/assets/${id}`, { headers })
  }
})

test("a narrow workspace dismisses the drawer and reveals the active tab", async ({ page, request }) => {
  const headers = await apiSession(request)
  const ids: string[] = []
  try {
    await page.setViewportSize({ width: 375, height: 720 })
    const assets = [fixtureAsset("ssh"), fixtureAsset("ssh"), fixtureAsset("ssh")]
    for (const asset of assets) ids.push(await createAsset(request, headers, asset))
    await signIn(page)
    const toggle = page.locator('header button[aria-controls="asset-sidebar"]')
    await toggle.click()
    await page.keyboard.press("Escape")
    await expect(toggle).toBeFocused()
    for (const asset of assets) {
      await toggle.click()
      await assetButton(page, asset.name).click()
      await expect(toggle).toHaveAttribute("aria-expanded", "false")
      await expectConnected(page, asset.name)
      await expect(page.getByRole("tab", { selected: true })).toBeInViewport({ ratio: 0.99 })
    }
  } finally {
    for (const id of ids) await request.delete(`/api/assets/${id}`, { headers })
  }
})

test.describe("short touch screens", () => {
  test.use({ hasTouch: true })

  test("landscape connection keeps desktop preferences and clipboard feedback in view", async ({ page, request }) => {
    const headers = await apiSession(request)
    const asset = fixtureAsset("ssh")
    const id = await createAsset(request, headers, asset)
    try {
      await page.setViewportSize({ width: 844, height: 390 })
      await signIn(page)
      const toggle = page.locator('header button[aria-controls="asset-sidebar"]')
      await toggle.tap()
      await assetButton(page, asset.name).tap()
      await expectConnected(page, asset.name)
      await expect(toggle).toHaveAttribute("aria-expanded", "false")

      await page.setViewportSize({ width: 568, height: 320 })
      await clipboardButton(page).tap()
      const dialog = page.getByRole("dialog", { name: "Clipboard" })
      await dialog.getByRole("textbox").fill("landscape")
      await expect(dialog.getByRole("status")).toHaveText("Clipboard synced to remote")
      await expect(dialog.getByRole("status")).toBeInViewport({ ratio: 1 })
      await dialog.getByRole("button", { name: "Close" }).tap()

      await page.setViewportSize({ width: 1280, height: 720 })
      await expect(toggle).toHaveAttribute("aria-expanded", "true")
    } finally {
      await request.delete(`/api/assets/${id}`, { headers })
    }
  })
})

test("RDP accepts a self-signed certificate by default and persists strict verification", async ({ page, request }) => {
  const headers = await apiSession(request)
  const asset = fixtureAsset("rdp")
  const id = await createAsset(request, headers, asset)
  try {
    await signIn(page)
    const edit = assetButton(page, asset.name).locator("..").getByRole("button", { name: "Edit asset" })
    const dialog = page.getByRole("dialog")
    const verify = dialog.getByLabel("Verify RDP certificate")
    const probe = dialog.getByRole("button", { name: "Test connection" })
    await edit.click()
    await expect(verify).not.toBeChecked()
    await probe.click()
    await expect(dialog.getByRole("status")).toContainText("RDP server reachable")
    await verify.check()
    await dialog.getByRole("button", { name: "Save changes" }).click()
    await expect(dialog).toBeHidden()
    await page.reload()
    await edit.click()
    await expect(verify).toBeChecked()
    await probe.click()
    await expect(dialog.getByRole("status")).toContainText("Connection failed")
    await verify.uncheck()
    await probe.click()
    await expect(dialog.getByRole("status")).toContainText("RDP server reachable")
  } finally {
    await request.delete(`/api/assets/${id}`, { headers })
  }
})

async function editAssetProtocol(page: Page, name: string, protocol: "ssh" | "rdp") {
  await assetButton(page, name).locator("..").getByRole("button", { name: "Edit asset" }).click()
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("button", { name: protocol, exact: true }).click()
  if (protocol === "rdp") await expect(dialog.getByLabel("Verify RDP certificate")).not.toBeChecked()
  await dialog.getByLabel("Port", { exact: true }).fill(String(protocols[protocol].port))
  await dialog.getByLabel("Connection password").fill(protocols[protocol].password)
  await dialog.getByRole("button", { name: "Save changes" }).click()
  await expect(dialog).toBeHidden()
}

test("editing SSH to RDP shows audio only after reconnect", async ({ page, request }) => {
  const headers = await apiSession(request)
  const asset = fixtureAsset("ssh")
  const id = await createAsset(request, headers, asset)
  const tunnels = watchTunnels(page)
  const sound = page.getByRole("button", { name: "Audio", exact: true })

  try {
    await signIn(page)
    await assetButton(page, asset.name).dblclick()
    await expectConnected(page, asset.name)
    await expect(sound).toHaveCount(0)

    await editAssetProtocol(page, asset.name, "rdp")
    await expect(sound).toHaveCount(0)
    expect(tunnels.opened()).toBe(1)
    expect(tunnels.closed()).toBe(0)

    await page.getByRole("button", { name: "Reconnect" }).click()
    await expect.poll(tunnels.opened).toBe(2)
    await expectConnected(page, asset.name)
    await expect(sound).toBeEnabled()
    await expect(sound).toHaveAttribute("aria-pressed", "false")
  } finally {
    await request.delete(`/api/assets/${id}`, { headers })
  }
})

test("editing RDP to SSH keeps audio controls until reconnect", async ({ page, request }) => {
  const headers = await apiSession(request)
  const asset = fixtureAsset("rdp")
  const id = await createAsset(request, headers, asset)
  const tunnels = watchTunnels(page)
  const sound = page.getByRole("button", { name: "Audio", exact: true })

  try {
    await signIn(page)
    await assetButton(page, asset.name).dblclick()
    await expectConnected(page, asset.name)
    await sound.click()
    await expect(sound).toHaveAttribute("aria-pressed", "true")

    await editAssetProtocol(page, asset.name, "ssh")
    await expect(sound).toHaveAttribute("aria-pressed", "true")
    await sound.click()
    await expect(sound).toHaveAttribute("aria-pressed", "false")
    expect(tunnels.opened()).toBe(1)
    expect(tunnels.closed()).toBe(0)

    await page.getByRole("button", { name: "Reconnect" }).click()
    await expect.poll(tunnels.opened).toBe(2)
    await expectConnected(page, asset.name)
    await expect(sound).toHaveCount(0)
  } finally {
    await request.delete(`/api/assets/${id}`, { headers })
  }
})

test("RDP audio is muted by default, plays on click, and mutes on reconnect", async ({ page, request }) => {
  const headers = await apiSession(request)
  const asset = fixtureAsset("rdp")
  const id = await createAsset(request, headers, asset)
  const tunnels = watchTunnels(page)
  let audioStreams = 0
  page.on("websocket", (socket) => {
    socket.on("framereceived", ({ payload }) => {
      if (payload.toString().includes("5.audio,")) audioStreams++
    })
  })
  await page.addInitScript(() => {
    const counters = { created: 0, played: 0, closed: 0 }
    Object.defineProperty(window, "__audioCounters", { value: counters })
    window.AudioContext = new Proxy(window.AudioContext, {
      construct(target, args) {
        counters.created++
        return Reflect.construct(target, args)
      },
    })
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...args: Parameters<AudioBufferSourceNode["start"]>) {
      start.apply(this, args)
      if (this.buffer?.getChannelData(0).some((sample) => Math.abs(sample) > 0.01)) counters.played++
    }
    const close = AudioContext.prototype.close
    AudioContext.prototype.close = function (this: AudioContext) {
      counters.closed++
      return close.call(this)
    }
  })
  const counters = () => page.evaluate(() => (window as Window & {
    __audioCounters: { created: number; played: number; closed: number }
  }).__audioCounters)
  const playTone = async () => {
    const response = await request.post(`${desktop}/rdp/audio`)
    expect(response.status(), await response.text()).toBe(204)
  }

  try {
    await signIn(page)
    await connectFixture(page, request, asset)
    const sound = page.getByRole("button", { name: "Audio", exact: true })
    await expect(sound).toHaveAttribute("aria-pressed", "false")
    await expect.poll(async () => (await request.post(`${desktop}/rdp/audio`)).status()).toBe(204)
    await expect.poll(() => audioStreams).toBeGreaterThan(0)
    expect(await counters()).toEqual({ created: 0, played: 0, closed: 0 })

    await sound.click()
    await expect(sound).toHaveAttribute("aria-pressed", "true")
    await playTone()
    await expect.poll(async () => (await counters()).played).toBeGreaterThan(0)
    await sound.click()
    await expect(sound).toHaveAttribute("aria-pressed", "false")
    const muted = await counters()
    expect(muted).toMatchObject({ created: 1, closed: 1 })
    await playTone()
    expect(await counters()).toEqual(muted)

    await page.setViewportSize({ width: 480, height: 720 })
    await expect(sound).toBeVisible()
    await sound.click()
    await expect(sound).toHaveAttribute("aria-pressed", "true")
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.getByRole("button", { name: "Reconnect" }).click()
    await expect.poll(tunnels.opened).toBe(2)
    await expectConnected(page, asset.name)
    await expect(sound).toHaveAttribute("aria-pressed", "false")
    expect(await counters()).toMatchObject({ created: 2, closed: 2 })
  } finally {
    await request.delete(`/api/assets/${id}`, { headers })
  }
})

test("asset dialogs isolate local input and restore the SSH keyboard", async ({ page, request }) => {
  const headers = await apiSession(request)
  const asset = fixtureAsset("ssh")
  const id = await createAsset(request, headers, asset)
  const tunnels = watchTunnels(page)
  try {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"])
    await signIn(page)
    await assetButton(page, asset.name).dblclick()
    await expectConnected(page, asset.name)
    const dialog = page.getByRole("dialog")
    for (const action of ["Cancel", "Save changes"]) {
      await assetButton(page, asset.name).locator("..").getByRole("button", { name: "Edit asset" }).click()
      await expect(dialog).toBeVisible()
      const before = tunnels.frames.length
      await page.evaluate((value) => navigator.clipboard.writeText(value), randomUUID())
      await dialog.getByLabel("Host", { exact: true }).fill("other.invalid")
      await expect(dialog.getByLabel("Connection password")).toHaveAttribute("required", "")
      await dialog.getByLabel("Host", { exact: true }).fill(asset.host)
      await expect(dialog.getByLabel("Connection password")).not.toHaveAttribute("required")
      await dialog.getByRole("button", { name: action }).click()
      await expect(dialog).toBeHidden()
      await page.getByRole("tabpanel").locator("textarea").focus()
      await page.keyboard.press("a")
      await expect.poll(() => tunnels.frames.slice(before).filter((f) => f.includes("3.key")).length).toBe(2)
      expect(tunnels.frames.slice(before).some((f) => f.includes("9.clipboard"))).toBe(false)
    }
    const add = page.locator("#asset-sidebar").getByRole("button", { name: "Add asset" })
    await add.click()
    await dialog.getByRole("button", { name: "Saved password" }).click()
    await dialog.getByLabel("Connection password").fill("discard me")
    await dialog.getByRole("button", { name: "Cancel" }).click()
    await add.click()
    await dialog.getByRole("button", { name: "Saved password" }).click()
    await expect(dialog.getByLabel("Connection password")).toHaveValue("")
  } finally {
    await request.delete(`/api/assets/${id}`, { headers })
  }
})

test("connection uses the issued name and survives a transient asset list failure", async ({ page, request }) => {
  const headers = await apiSession(request)
  const asset = fixtureAsset("ssh")
  const id = await createAsset(request, headers, asset)
  try {
    await signIn(page)
    await expect(assetButton(page, asset.name)).toBeVisible()
    const renamed = { ...asset, name: asset.name + " renamed" }
    expect((await request.put(`/api/assets/${id}`, { headers, data: renamed })).status()).toBe(200)
    await assetButton(page, asset.name).dblclick()
    await expectConnected(page, renamed.name)
    await page.route("**/api/assets", (route) => route.fulfill({ status: 503, json: { error: "Unavailable" } }), { times: 1 })
    await page.reload()
    await expect(page.getByText("Unavailable")).toBeVisible()
    await page.getByRole("button", { name: "Retry" }).click()
    await expectConnected(page, renamed.name)
  } finally {
    await request.delete(`/api/assets/${id}`, { headers })
  }
})
