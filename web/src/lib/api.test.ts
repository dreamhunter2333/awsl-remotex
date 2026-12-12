// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { api, completeOIDC, lastOIDCProvider, startOIDC } from "./api"

beforeEach(() => {
  const storage = new Map<string, string>()
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  })
})

afterEach(() => {
  sessionStorage.clear()
  window.history.replaceState(null, "", "/")
  vi.unstubAllGlobals()
})

it("uses the login JWT for API and tunnel requests and clears it on logout", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ token: "login.jwt" }))
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json({ token: "tunnel.jwt" }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json({ authenticated: false }))
  vi.stubGlobal("fetch", fetch)

  localStorage.setItem("awsl-remotex.oidc-provider", "fixture")
  await api.login("operator", "password")
  expect(localStorage.getItem("awsl-remotex.oidc-provider")).toBeNull()
  await api.listAssets()
  await expect(api.tunnelTicket(new AbortController().signal)).resolves.toBe("tunnel.jwt")
  await api.logout()
  await api.authStatus()

  for (const [, options] of fetch.mock.calls.slice(1, 4)) {
    expect(new Headers(options?.headers).get("Authorization")).toBe("Bearer login.jwt")
  }
  expect(new Headers(fetch.mock.calls[4][1]?.headers).get("Authorization")).toBeNull()
})

it("exchanges the OIDC code once and removes it from the browser URL", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json({ token: "oidc.jwt" }))
  vi.stubGlobal("fetch", fetch)
  const authorization = { provider: "fixture", callbackUrl: window.location.origin + "/auth/callback/fixture", issuer: "https://fixture.example", state: "expected", verifier: "verifier", nonce: "nonce" }
  sessionStorage.setItem("awsl-remotex.oidc", JSON.stringify(authorization))
  window.history.replaceState(null, "", "/auth/callback/fixture?code=one-time-code&state=expected")

  await Promise.all([completeOIDC(), completeOIDC()])
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fetch).toHaveBeenCalledWith("/api/auth/oidc/exchange", expect.objectContaining({
    body: JSON.stringify({ code: "one-time-code", provider: "fixture", callbackUrl: authorization.callbackUrl, verifier: "verifier", nonce: "nonce" }),
  }))
  expect(sessionStorage.getItem("awsl-remotex.jwt")).toBe("oidc.jwt")
  expect(localStorage.getItem("awsl-remotex.oidc-provider")).toBe("fixture")
  expect(localStorage.getItem("awsl-remotex.jwt")).toBeNull()
  expect(window.location.pathname + window.location.search).toBe("/")
  const status = { required: true, authenticated: false, password: true, oidcProviders: [{ id: "fixture", name: "Fixture" }], sessionIdleSeconds: 60 }
  expect(lastOIDCProvider(status)).toBe("fixture")
  localStorage.removeItem("awsl-remotex.oidc-provider")
  expect(lastOIDCProvider(status)).toBeUndefined()

  for (const callback of [
    "/auth/callback/fixture?code=another-code&state=wrong",
    "/auth/callback/other?code=another-code&state=expected",
    "/auth/callback/fixture?code=another-code&state=expected&iss=https://other.example",
  ]) {
    sessionStorage.setItem("awsl-remotex.oidc", JSON.stringify(authorization))
    window.history.replaceState(null, "", callback)
    await expect(completeOIDC()).rejects.toThrow("Invalid OIDC callback")
  }
  expect(fetch).toHaveBeenCalledTimes(1)
})

it("allows another automatic sign-in after an OIDC start request fails", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")))
  await expect(startOIDC("fixture")).rejects.toThrow("offline")
  expect(api.autoLoginPaused()).toBe(false)
})

it("keeps the last OIDC provider across proxy JWT exchanges", async () => {
  localStorage.setItem("awsl-remotex.oidc-provider", "fixture")
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ token: "proxy.jwt" })))
  await api.loginProxyJWT(new AbortController().signal)
  expect(localStorage.getItem("awsl-remotex.oidc-provider")).toBe("fixture")
})

it("does not discard a newer JWT when an older request fails", async () => {
  let rejectOldToken!: (response: Response) => void
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockReturnValueOnce(new Promise((resolve) => { rejectOldToken = resolve }))
    .mockResolvedValueOnce(Response.json({ token: "new-jwt" }))
  vi.stubGlobal("fetch", fetch)
  sessionStorage.setItem("awsl-remotex.jwt", "old-jwt")

  const rejected = expect(api.listAssets()).rejects.toThrow("authentication required")
  await api.login("operator", "password")
  rejectOldToken(Response.json({ error: "authentication required" }, {
    status: 401, headers: { "WWW-Authenticate": "Bearer" },
  }))

  await rejected
  expect(sessionStorage.getItem("awsl-remotex.jwt")).toBe("new-jwt")
})
