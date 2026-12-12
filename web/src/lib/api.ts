import { readLocalStorage, writeLocalStorage } from "./local-storage"

export type Protocol = "ssh" | "rdp" | "vnc"
export type CredentialType = "prompt" | "password" | "private-key"

export interface VNCSettings {
  encodings?: "tight"
  colorDepth?: 8 | 16 | 24 | 32
  cursor?: "remote"
  wheelDirection?: "reverse"
  clipboardEncoding?: "UTF-8"
}

export interface AssetSettings {
  rdp?: { ignoreCert?: boolean }
  vnc?: VNCSettings
}

export interface Asset {
  id: string
  name: string
  group: string
  protocol: Protocol
  host: string
  port: number
  username: string
  settings?: AssetSettings
  credentialType: CredentialType
  credentialConfigured: boolean
  createdAt: string
  updatedAt: string
}

export interface AssetInput {
  name: string
  group: string
  protocol: Protocol
  host: string
  port: number
  username: string
  settings?: AssetSettings
  credentialType: CredentialType
  password?: string
  privateKey?: string
  passphrase?: string
}

export interface ConnectionTicket {
  asset?: Asset
  url: string
  expiresAt: string
  protocol: Protocol
}

export interface OIDCProvider {
  id: string
  name: string
}

export interface AuthStatus {
  required: boolean
  authenticated: boolean
  password: boolean
  oidcProviders: OIDCProvider[]
  proxyJWT?: boolean
  sessionExpiresInMs?: number
  sessionIdleSeconds: number
}

export interface ConnectionTest {
  reachable: boolean
  loginUnverified?: boolean
  latencyMs: number
  message: string
}

const sessionKey = "awsl-remotex.jwt"
const oidcKey = "awsl-remotex.oidc"
const providerKey = "awsl-remotex.oidc-provider"
const signedOutKey = "awsl-remotex.signed-out"
let oidcCallback: Promise<boolean> | undefined

export function lastOIDCProvider(status: AuthStatus) {
  const id = sessionStorage.getItem(providerKey) ?? readLocalStorage(providerKey)
  return status.oidcProviders.find((provider) => provider.id === id)?.id
}

export const sessionExpiredEvent = "awsl-remotex:session-expired"

export function expireSession() {
  sessionStorage.removeItem(sessionKey)
  window.dispatchEvent(new Event(sessionExpiredEvent))
}

export async function fetchWithSession(path: string, init?: RequestInit) {
  const headers = new Headers(init?.headers)
  const token = globalThis.sessionStorage?.getItem(sessionKey)
  if (token) headers.set("Authorization", `Bearer ${token}`)
  const response = await fetch(path, { ...init, headers })
  if (token && response.status === 401 && response.headers.get("WWW-Authenticate") === "Bearer" &&
    sessionStorage.getItem(sessionKey) === token) {
    expireSession()
  }
  return response
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  if (init?.body) headers.set("Content-Type", "application/json")
  const response = await fetchWithSession(path, { ...init, headers })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null
    throw new Error(body?.error || `请求失败：${response.status}`)
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

async function signIn(path: string, input?: object, signal?: AbortSignal, provider = "") {
  const result = await request<{ token: string } | undefined>(path, { method: "POST", body: JSON.stringify(input), signal })
  if (!result || signal?.aborted) return
  sessionStorage.setItem(sessionKey, result.token)
  sessionStorage.setItem(providerKey, provider)
  writeLocalStorage(providerKey, provider || null)
  sessionStorage.removeItem(signedOutKey)
}

interface OIDCAuthorization {
  callbackUrl: string
  issuer: string
  state: string
  verifier: string
  nonce: string
}

export async function startOIDC(provider: string, signal?: AbortSignal) {
  sessionStorage.setItem(providerKey, "")
  const { url, ...authorization } = await request<OIDCAuthorization & { url: string }>(
    "/api/auth/oidc/start", { method: "POST", body: JSON.stringify({ provider }), signal },
  )
  if (signal?.aborted) return
  if (new URL(authorization.callbackUrl).origin !== window.location.origin) {
    throw new Error("OIDC callback must use the current origin")
  }
  sessionStorage.setItem(oidcKey, JSON.stringify({ provider, ...authorization, returnUrl: window.location.href }))
  window.location.assign(url)
}

export function completeOIDC() {
  if (oidcCallback) return oidcCallback
  if (!window.location.pathname.startsWith("/auth/callback/")) return Promise.resolve(false)
  oidcCallback = (async () => {
    const parameters = new URLSearchParams(window.location.search)
    const callback = window.location.origin + window.location.pathname
    const stored = sessionStorage.getItem(oidcKey)
    sessionStorage.removeItem(oidcKey)
    sessionStorage.setItem(providerKey, "")
    window.history.replaceState(null, "", "/")
    const authorization = stored ? JSON.parse(stored) as OIDCAuthorization & { provider: string; returnUrl?: string } : undefined
    const code = parameters.get("code")
    const issuer = parameters.get("iss")
    if (!authorization?.provider || !authorization.callbackUrl || new URL(authorization.callbackUrl).href !== callback ||
      parameters.get("state") !== authorization.state || !code || parameters.has("error") ||
      (issuer !== null && issuer !== authorization.issuer)) {
      throw new Error("Invalid OIDC callback")
    }
    const { provider, callbackUrl, verifier, nonce } = authorization
    await signIn("/api/auth/oidc/exchange", { code, provider, callbackUrl, verifier, nonce }, undefined, provider)
    if (authorization.returnUrl?.startsWith(window.location.origin + "/")) {
      window.history.replaceState(null, "", authorization.returnUrl)
    }
    return true
  })().finally(() => { oidcCallback = undefined })
  return oidcCallback
}

export const api = {
  authStatus: (signal?: AbortSignal) => request<AuthStatus>("/api/auth/status", { signal }),
  login: (username: string, password: string) => signIn("/api/auth/login", { username, password }),
  signedOut: () => sessionStorage.getItem(signedOutKey) === "1",
  loginProxyJWT: (signal: AbortSignal) => signIn("/api/auth/session", undefined, signal),
  logout: async () => {
    await request<void>("/api/auth/session", { method: "DELETE", signal: AbortSignal.timeout(10_000) })
    sessionStorage.removeItem(sessionKey)
    sessionStorage.removeItem(providerKey)
    writeLocalStorage(providerKey, null)
    sessionStorage.setItem(signedOutKey, "1")
  },
  tunnelTicket: async (signal: AbortSignal) => {
    if (!globalThis.sessionStorage?.getItem(sessionKey)) return undefined
    return (await request<{ token: string } | undefined>("/api/auth/tunnel", { method: "POST", signal }))?.token
  },
  listAssets: (signal?: AbortSignal) => request<Asset[]>("/api/assets", { signal }),
  createAsset: (input: AssetInput) =>
    request<Asset>("/api/assets", { method: "POST", body: JSON.stringify(input) }),
  updateAsset: (id: string, input: AssetInput) =>
    request<Asset>(`/api/assets/${id}`, { method: "PUT", body: JSON.stringify(input) }),
  connectAsset: (id: string, theme: "dark" | "light", signal?: AbortSignal) =>
    request<ConnectionTicket>(`/api/assets/${id}/connect?theme=${theme}`, { method: "POST", signal }),
  testAsset: (asset: AssetInput, assetId?: string, signal?: AbortSignal) =>
    request<ConnectionTest>("/api/assets/test", { method: "POST", body: JSON.stringify({ assetId, asset }), signal }),
  deleteAsset: (id: string) => request<void>(`/api/assets/${id}`, { method: "DELETE" }),
}
