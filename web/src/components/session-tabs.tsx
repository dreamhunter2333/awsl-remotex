import { useLayoutEffect, useRef } from "react"
import { CircleAlert, LoaderCircle, X } from "lucide-react"

import { AssetName } from "@/components/asset-name"
import type { Asset } from "@/lib/api"
import { protocolMeta } from "@/lib/assets"
import { usePreferences } from "@/lib/preferences"
import { cn } from "@/lib/utils"

interface SessionTabsProps {
  assets: Asset[]
  activeSession?: string
  connectedIDs: Set<string>
  connectingIDs: Set<string>
  onActivate: (id: string) => void
  onClose: (id: string) => void
}

export function SessionTabs({ assets, activeSession, connectedIDs, connectingIDs, onActivate, onClose }: SessionTabsProps) {
  const { t } = usePreferences()
  const listRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    const active = list.querySelector('[aria-selected="true"]')?.parentElement
    if (!active) return
    const reveal = () => {
      const tab = active.getBoundingClientRect()
      const bounds = list.getBoundingClientRect()
      if (tab.left < bounds.left) list.scrollLeft += tab.left - bounds.left
      else if (tab.right > bounds.right) list.scrollLeft += tab.right - bounds.right
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(list)
    observer.observe(active)
    return () => observer.disconnect()
  }, [activeSession, assets.length])

  return (
    <div ref={listRef} role="tablist" data-local-keyboard className="flex min-w-0 flex-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {assets.map((asset, index) => {
        const { id } = asset
        const meta = protocolMeta[asset.protocol]
        const isActive = activeSession === id
        const status = connectedIDs.has(id) ? "connected" : connectingIDs.has(id) ? "connecting" : "disconnected"
        return (
          <div key={id} className={cn(
            "group grid h-full min-w-[min(132px,100%)] max-w-[min(190px,100%)] grid-cols-[minmax(0,1fr)_36px] sm:grid-cols-[minmax(0,1fr)_24px] items-center border-r border-b-2 border-[var(--border)] text-[11px] font-medium text-[var(--muted)] transition hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]",
            isActive ? "border-b-[var(--accent)] bg-[var(--background)] text-[var(--foreground)]" : "border-b-transparent",
          )}>
            <button
              type="button"
              role="tab"
              id={`session-tab-${id}`}
              aria-controls={`session-panel-${id}`}
              aria-label={asset.name}
              aria-selected={isActive}
              title={asset.name + " · " + asset.host + ":" + asset.port + " · " + t(status)}
              aria-description={t(status)}
              tabIndex={isActive ? 0 : -1}
              onKeyDown={(event) => {
                const last = assets.length - 1
                const next = event.key === "Home" ? 0 : event.key === "End" ? last
                  : event.key === "ArrowLeft" ? (index + last) % (last + 1)
                  : event.key === "ArrowRight" ? (index + 1) % (last + 1) : undefined
                if (next === undefined) return
                event.preventDefault()
                const nextID = assets[next].id
                onActivate(nextID)
                document.getElementById(`session-tab-${nextID}`)?.focus()
              }}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onActivate(id)}
              className="grid h-full min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-1.5 px-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)]"
            >
              {status === "connecting" ? <LoaderCircle className="size-3 animate-spin" />
                : status === "disconnected" ? <CircleAlert className="size-3 text-[var(--danger)]" />
                : <span className={cn("font-mono text-[9px]", meta.color)}>{meta.label}</span>}
              <AssetName name={asset.name} />
            </button>
            <button type="button" aria-label={t("closeSession", { name: asset.name })} onClick={() => onClose(id)} className="grid size-9 sm:size-5 place-items-center rounded-md text-[var(--subtle)] outline-none hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"><X className="size-3" /></button>
          </div>
        )
      })}
    </div>
  )
}
