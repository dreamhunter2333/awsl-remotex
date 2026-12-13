import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { LogOut, PanelLeftClose, PanelLeftOpen } from "lucide-react"

import { AssetDialog } from "@/components/asset-dialog"
import { AssetSidebar } from "@/components/asset-sidebar"
import { LoadingScreen, LoginScreen } from "@/components/auth-screens"
import { ClipboardDialog } from "@/components/clipboard-dialog"
import { GitHubMark } from "@/components/icons/github-mark"
import { PreferenceControls } from "@/components/preference-controls"
import { SessionActions } from "@/components/session-actions"
import { SessionViewport } from "@/components/session"
import { SessionTabs } from "@/components/session-tabs"
import { Button } from "@/components/ui/button"
import { WorkspaceStart } from "@/components/workspace-start"
import { api, completeOIDC, expireSession, lastOIDCProvider, sessionExpiredEvent, startOIDC, type Asset, type AssetInput, type AuthStatus } from "@/lib/api"
import { getAudioContextConstructor } from "@/lib/guacamole-audio"
import type { ClipboardDirection } from "@/lib/guacamole-session"
import { readLocalStorage, writeLocalStorage } from "@/lib/local-storage"
import { usePreferences } from "@/lib/preferences"
import { cn } from "@/lib/utils"
import { useSessions } from "@/hooks/use-sessions"

const drawerQuery = "(width < 640px), (pointer: coarse) and (orientation: landscape) and (max-height: 500px)"
const sidebarKey = "awsl-remotex.sidebar"

export default function App() {
  const { t } = usePreferences()
  const [authStatus, setAuthStatus] = useState<AuthStatus>()
  const [assets, setAssets] = useState<Asset[]>([])
  const [assetsLoaded, setAssetsLoaded] = useState(false)
  const [selectedAsset, setSelectedAsset] = useState<string>()
  const workspaceRequest = useRef<AbortController>(null)
  const [loggingOut, setLoggingOut] = useState(false)
  const loggingOutRef = useRef(false)
  const [error, setError] = useState("")
  const [oidcCallbackFailed, setOIDCCallbackFailed] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingAsset, setEditingAsset] = useState<Asset>()
  const [drawerMode, setDrawerMode] = useState(() => window.matchMedia(drawerQuery).matches)
  const [desktopCollapsed, setDesktopCollapsed] = useState(() => readLocalStorage(sidebarKey) === "collapsed")
  const [drawerOpen, setDrawerOpen] = useState(false)
  const sidebarCollapsed = drawerMode ? !drawerOpen : desktopCollapsed
  const sidebarToggle = useRef<HTMLButtonElement>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [clipboardOpen, setClipboardOpen] = useState(false)
  const [sessionClipboards, setSessionClipboards] = useState<Record<string, string>>({})
  const [clipboardNotice, setClipboardNotice] = useState<{ sessionID: string; message: string; succeeded: boolean }>()
  const sessionLayoutRef = useRef<HTMLElement>(null)
  const session = useSessions(
    assets,
    Boolean(authStatus?.authenticated && assetsLoaded && !loggingOut),
    (authStatus?.sessionIdleSeconds ?? 86_400) * 1_000,
    t("connectionFailed"),
    t("sessionEnded"),
    t("guacamoleTimeoutError"),
  )
  const resetSessions = session.reset
  const clearWorkspace = useCallback(() => {
    workspaceRequest.current?.abort()
    setError("")
    setAssets([])
    setAssetsLoaded(false)
    setSelectedAsset(undefined)
    setSessionClipboards({})
    setClipboardOpen(false)
    setClipboardNotice(undefined)
    setDialogOpen(false)
    setDrawerOpen(false)
    setEditingAsset(undefined)
    setAuthStatus((status) => status && { ...status, authenticated: false })
  }, [])

  const openWorkspace = useCallback(async (mode: "auto" | "manual" | "proxy-expired" = "auto") => {
    workspaceRequest.current?.abort()
    const request = new AbortController()
    const { signal } = request
    workspaceRequest.current = request
    setError("")
    setOIDCCallbackFailed(false)
    let status: AuthStatus | undefined
    try {
      const callback = await completeOIDC().catch(() => {
        if (!signal.aborted) setOIDCCallbackFailed(true)
        return true
      })
      if (signal.aborted) return
      status = await api.authStatus(signal)
      if (signal.aborted) return
      const canResume = !status.authenticated && !callback && (mode === "manual" || !api.autoLoginPaused())
      if (canResume && status.proxyJWT) {
        await api.loginProxyJWT(signal)
        if (signal.aborted) return
        status = await api.authStatus(signal)
        if (signal.aborted) return
      } else if (canResume) {
        const provider = lastOIDCProvider(status)
        if (provider) return await startOIDC(provider, signal)
      }
      setAuthStatus(status)
      if (!status.authenticated) return
      const currentAssets = await api.listAssets(signal)
      if (signal.aborted) return
      setAssets(currentAssets)
      setAssetsLoaded(true)
    } catch (reason) {
      if (signal.aborted) return
      if (mode === "proxy-expired" && !status) return window.location.reload()
      if (status) setAuthStatus(status)
      setError(reason instanceof Error ? reason.message : "Authentication failed")
    }
  }, [])

  const finishLogin = () => openWorkspace("manual")

  useEffect(() => {
    const onExpired = () => {
      if (loggingOutRef.current) return
      const resume = Boolean(assetsLoaded && authStatus && (authStatus.proxyJWT || lastOIDCProvider(authStatus)))
      void resetSessions(resume)
      clearWorkspace()
      if (!resume) return
      setAuthStatus(undefined)
      void openWorkspace(authStatus?.proxyJWT ? "proxy-expired" : "auto")
    }
    window.addEventListener(sessionExpiredEvent, onExpired)
    return () => window.removeEventListener(sessionExpiredEvent, onExpired)
  }, [assetsLoaded, authStatus, clearWorkspace, openWorkspace, resetSessions])

  useEffect(() => {
    if (!authStatus?.authenticated || authStatus.sessionExpiresInMs === undefined) return
    const expires = Date.now() + authStatus.sessionExpiresInMs
    let timer: number
    const check = () => {
      window.clearTimeout(timer)
      const remaining = expires - Date.now()
      if (remaining <= 0) return expireSession()
      timer = window.setTimeout(check, Math.min(remaining, 2_147_483_647))
    }
    check()
    document.addEventListener("visibilitychange", check)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener("visibilitychange", check)
    }
  }, [authStatus])

  useEffect(() => {
    void openWorkspace()
    return () => workspaceRequest.current?.abort()
  }, [openWorkspace])

  useEffect(() => {
    const onFullscreenChange = () => setFullscreen(Boolean(document.fullscreenElement && document.fullscreenElement === sessionLayoutRef.current))
    document.addEventListener("fullscreenchange", onFullscreenChange)
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange)
  }, [])

  useEffect(() => {
    const workspace = sessionLayoutRef.current
    if (!workspace || !fullscreen || session.sessions.length || document.fullscreenElement !== workspace) return
    void document.exitFullscreen().catch(() => setFullscreen(document.fullscreenElement === workspace))
  }, [fullscreen, session.sessions.length])

  useEffect(() => {
    const media = window.matchMedia(drawerQuery)
    const resize = () => {
      setDrawerMode(media.matches)
      setDrawerOpen(false)
    }
    media.addEventListener?.("change", resize)
    resize()
    return () => media.removeEventListener?.("change", resize)
  }, [])

  useEffect(() => {
    writeLocalStorage(sidebarKey, desktopCollapsed ? "collapsed" : "expanded")
  }, [desktopCollapsed])

  useEffect(() => {
    if (!clipboardNotice) return
    const timer = window.setTimeout(() => setClipboardNotice(undefined), 2500)
    return () => window.clearTimeout(timer)
  }, [clipboardNotice])

  const clipboardToast = clipboardNotice?.sessionID === session.activeSession ? clipboardNotice : undefined
  const assetsByID = useMemo(() => new Map(assets.map((asset) => [asset.id, asset])), [assets])
  const openAssets = session.sessions.flatMap((id) => {
    const asset = session.connections[id]?.asset ?? assetsByID.get(id)
    return asset ? [asset] : []
  })
  const activeAsset = assetsByID.get(session.activeSession ?? "")
  const activeConnected = Boolean(activeAsset && session.connectedIDs.has(activeAsset.id))
  const activeConnecting = Boolean(activeAsset && session.connectingIDs.has(activeAsset.id))
  const activeConnection = activeAsset && session.connections[activeAsset.id]
  const sidebarAction = t(sidebarCollapsed ? "expandSidebar" : "collapseSidebar")
  const toggleSidebar = () => drawerMode ? setDrawerOpen(!drawerOpen) : setDesktopCollapsed(!desktopCollapsed)
  const dismissDrawer = () => {
    setDrawerOpen(false)
    sidebarToggle.current?.focus()
  }
  const findAsset = () => {
    if (sidebarCollapsed) toggleSidebar()
    if (!drawerMode) requestAnimationFrame(() => document.querySelector<HTMLInputElement>("#asset-sidebar input")?.focus())
  }
  const connect = (asset: Asset) => {
    setSelectedAsset(asset.id)
    setDrawerOpen(false)
    session.open(asset)
  }
  const target = activeConnection?.asset ?? activeAsset
  const selected = assetsByID.get(selectedAsset ?? "")

  const closeDialog = () => {
    setDialogOpen(false)
    setEditingAsset(undefined)
  }

  const saveAsset = async (input: AssetInput) => {
    const asset = editingAsset ? await api.updateAsset(editingAsset.id, input) : await api.createAsset(input)
    setAssets((current) => editingAsset
      ? current.map((item) => item.id === asset.id ? asset : item)
      : [...current, asset])
    closeDialog()
    if (!editingAsset) setSelectedAsset(asset.id)
  }

  const deleteAsset = async (asset: Asset) => {
    await api.deleteAsset(asset.id)
    session.close(asset.id)
    setAssets((current) => current.filter((item) => item.id !== asset.id))
    setSelectedAsset((current) => current === asset.id ? undefined : current)
    closeDialog()
  }

  const openDialog = (asset?: Asset) => {
    setEditingAsset(asset)
    setDialogOpen(true)
  }

  const logout = async () => {
    if (loggingOutRef.current) return
    loggingOutRef.current = true
    setLoggingOut(true)
    setError("")
    try {
      await session.reset()
      await api.logout()
      clearWorkspace()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("connectionFailed"))
      if (drawerMode) setDrawerOpen(true)
      else setDesktopCollapsed(false)
    } finally {
      loggingOutRef.current = false
      setLoggingOut(false)
    }
  }

  const toggleFullscreen = async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen()
      return
    }
    await sessionLayoutRef.current?.requestFullscreen()
  }

  useEffect(() => {
    if (!activeConnected) setClipboardOpen(false)
    setSessionClipboards((current) => {
      const stale = Object.keys(current).filter((id) => !session.connectedIDs.has(id))
      if (!stale.length) return current
      const next = { ...current }
      for (const id of stale) delete next[id]
      return next
    })
  }, [activeConnected, session.connectedIDs])

  const showClipboardToast = (sessionID: string, direction: ClipboardDirection, succeeded: boolean, text?: string) => {
    if (text !== undefined) setSessionClipboards((current) => ({ ...current, [sessionID]: text }))
    const message = succeeded
      ? t(direction === "local-to-remote" ? "clipboardToRemote" : "clipboardToLocal")
      : t(direction === "local-to-remote" ? "clipboardToRemoteFailed" : "clipboardToLocalFailed")
    setClipboardNotice({ sessionID, message, succeeded })
  }

  if (loggingOut) {
    return <LoadingScreen message={t("signingOut")} error={false} />
  }
  if (!authStatus || (authStatus.authenticated && !assetsLoaded)) {
    return <LoadingScreen message={error || t(authStatus ? "loadingAssets" : "checkingAuthentication")} error={Boolean(error)} onRetry={finishLogin} />
  }
  if (!authStatus.authenticated) {
    return <LoginScreen onAuthenticated={finishLogin} password={authStatus.password} providers={authStatus.oidcProviders} proxyJWT={authStatus.proxyJWT} callbackError={error || (oidcCallbackFailed ? t("oidcLoginFailed") : undefined)} />
  }

  return (
    <div className="app-shell flex h-dvh flex-col overflow-hidden bg-[var(--background)] text-[var(--foreground)]">
      <header data-local-keyboard className="flex h-11 shrink-0 items-center gap-1 border-b border-[var(--border)] bg-[var(--panel)] px-3.5 sm:gap-2">
        <img src="/icon.svg" alt="" className="hidden size-6 sm:block" />
        <span className="min-w-0 truncate text-sm font-semibold tracking-[-0.025em]">Awsl RemoteX</span>
        <Button
          ref={sidebarToggle}
          variant="ghost"
          size="icon"
          className="size-9 shrink-0 sm:size-7"
          onClick={toggleSidebar}
          aria-controls="asset-sidebar"
          aria-expanded={!sidebarCollapsed}
          aria-label={sidebarAction}
          title={sidebarAction}
        >
          {sidebarCollapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
        </Button>
        <div className="min-w-0 flex-1">
          {target && (
            <div className="hidden items-center gap-2 px-3 text-xs sm:flex">
              <span className="truncate font-semibold" title={target.name}>{target.name}</span>
              <span className="hidden truncate font-mono text-[11px] text-[var(--muted)] lg:block">{target.host}:{target.port}</span>
              <span className="shrink-0 text-[11px] text-[var(--muted)]">{t(activeConnected ? "connected" : activeConnecting ? "connecting" : "disconnected")}</span>
            </div>
          )}
        </div>
        <a
          href="https://github.com/dreamhunter2333/awsl-remotex"
          target="_blank"
          aria-label={`Awsl RemoteX ${__APP_VERSION__} · GitHub`}
          title="GitHub"
          className="inline-flex size-9 shrink-0 items-center justify-center gap-1.5 rounded-md px-2 font-mono text-[10px] font-medium tabular-nums text-[var(--muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] sm:h-7 sm:w-auto"
        >
          <GitHubMark className="size-3.5 shrink-0" />
          <span className="hidden sm:inline">{__APP_VERSION__}</span>
        </a>
        <PreferenceControls />
        {authStatus.required && <Button variant="danger" size="icon" className="size-9 shrink-0 sm:size-7" onClick={logout} aria-label={t("logout")} title={t("logout")}><LogOut className="size-3.5" /></Button>}
      </header>

      <div className={cn(
        "relative grid min-h-0 flex-1 grid-rows-1 grid-cols-[0_minmax(0,1fr)] transition-[grid-template-columns] duration-200",
        !drawerMode && !sidebarCollapsed && "grid-cols-[min(32vw,260px)_minmax(0,1fr)]",
      )}>
        {drawerOpen && <div aria-hidden="true" className="absolute inset-0 z-20 bg-[var(--backdrop)]" onClick={dismissDrawer} />}
        <AssetSidebar
          assets={assets}
          activeAssetId={session.activeSession}
          selectedAsset={selectedAsset}
          collapsed={sidebarCollapsed}
          drawer={drawerMode}
          onDismiss={dismissDrawer}
          error={error}
          onAdd={() => openDialog()}
          onEdit={openDialog}
          onSelect={setSelectedAsset}
          onConnect={connect}
        />

        <main ref={sessionLayoutRef} inert={drawerOpen} className="@container col-start-2 flex min-w-0 flex-col bg-[var(--canvas)]">
          {(openAssets.length > 0 || fullscreen) && <div className="flex h-11 shrink-0 sm:h-9 border-b border-[var(--border)] bg-[var(--surface)]">
            <SessionTabs
              assets={openAssets}
              activeSession={session.activeSession}
              connectedIDs={session.connectedIDs}
              connectingIDs={session.connectingIDs}
              onActivate={session.setActiveSession}
              onClose={session.close}
            />
            <SessionActions
              key={session.activeSession}
              active={Boolean(activeAsset)}
              connected={activeConnected}
              connecting={activeConnecting}
              fullscreen={fullscreen}
              audioEnabled={Boolean(activeAsset && session.audioEnabledIDs.has(activeAsset.id))}
              showAudio={activeConnected && activeConnection?.protocol === "rdp" && Boolean(getAudioContextConstructor())}
              onToggleAudio={() => activeAsset && session.toggleAudio(activeAsset.id)}
              onClipboard={() => {
                setClipboardOpen(true)
                if (activeAsset) void session.syncClipboard(activeAsset.id)
              }}
              onKeyboard={() => activeAsset && session.showKeyboard(activeAsset.id)}
              onSendKeys={(keys) => activeAsset && session.sendKeys(activeAsset.id, keys)}
              onCaptureKeys={(onComplete) => activeAsset ? session.captureKeys(activeAsset.id, onComplete) : undefined}
              onReconnect={() => activeAsset && session.reconnect(activeAsset)}
              onFullscreen={toggleFullscreen}
              onDisconnect={() => activeAsset && session.close(activeAsset.id)}
            />
          </div>}

          <div className="relative min-h-0 flex-1 overflow-hidden bg-[var(--canvas)]">
            {openAssets.length === 0 && (
              <WorkspaceStart
                asset={selected}
                hasAssets={assets.length > 0}
                onAdd={() => openDialog()}
                onFind={findAsset}
                onConnect={connect}
              />
            )}
            {openAssets.map((asset) => {
              const { id } = asset
              return (
                <div key={id} id={`session-panel-${id}`} role="tabpanel" aria-labelledby={`session-tab-${id}`} className={cn("absolute inset-0", session.activeSession === id ? "visible z-10" : "invisible pointer-events-none")}>
                  <SessionViewport
                    ref={(handle) => session.registerHandle(id, handle)}
                    active={session.activeSession === id}
                    asset={asset}
                    connection={session.connections[id]}
                    connectionError={session.connectionErrors[id]}
                    connecting={session.connectingIDs.has(id)}
                    onReconnect={() => session.reconnect(asset)}
                    onSessionEnded={(message) => session.ended(id, message)}
                    onReady={() => session.ready(id)}
                    onActivity={() => session.activity(id)}
                    onAudioChanged={(enabled) => session.setAudioEnabled(id, enabled)}
                    onClipboard={(direction, succeeded, text) => showClipboardToast(id, direction, succeeded, text)}
                  />
                </div>
              )
            })}
          </div>
          <ClipboardDialog
            open={clipboardOpen && activeConnected}
            text={activeAsset ? sessionClipboards[activeAsset.id] ?? "" : ""}
            notification={clipboardToast}
            onChange={(text) => {
              if (!activeAsset) return
              setSessionClipboards((current) => ({ ...current, [activeAsset.id]: text }))
              session.sendClipboard(activeAsset.id, text)
            }}
            onClose={() => setClipboardOpen(false)}
          />
          {clipboardToast && !(clipboardOpen && activeConnected) && (
            <div role={clipboardToast.succeeded ? "status" : "alert"} className={cn(
              "fixed bottom-[calc(.75rem+env(safe-area-inset-bottom))] left-1/2 z-50 -translate-x-1/2 rounded-lg border bg-[var(--surface)] px-3 py-2 text-xs shadow-lg",
              clipboardToast.succeeded ? "border-[var(--green)] text-[var(--foreground)]" : "border-[var(--danger)] text-[var(--danger)]",
            )}>
              {clipboardToast.message}
            </div>
          )}
        </main>
      </div>

      {dialogOpen && <AssetDialog asset={editingAsset} onClose={closeDialog} onSubmit={saveAsset} onDelete={deleteAsset} />}
      {session.idleClosed && (
        <div className="fixed bottom-[calc(.75rem+env(safe-area-inset-bottom))] left-1/2 z-50 flex -translate-x-1/2 flex-col gap-1.5">
          <button type="button" onClick={session.clearIdleClosed} className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-xs shadow-lg">{t("idleSessionClosed", { name: session.idleClosed })}</button>
        </div>
      )}
    </div>
  )
}
