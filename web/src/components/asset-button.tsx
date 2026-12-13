import { ArrowRight, Monitor, Pencil, Server, SquareTerminal } from "lucide-react"

import { AssetName } from "@/components/asset-name"
import type { Asset } from "@/lib/api"
import { protocolMeta } from "@/lib/assets"
import { usePreferences } from "@/lib/preferences"
import { cn } from "@/lib/utils"

const protocolIcons = { ssh: SquareTerminal, rdp: Monitor, vnc: Server }

export function AssetButton({ asset, drawer, active, selected, onClick, onDoubleClick, onEdit }: {
  asset: Asset
  drawer: boolean
  active: boolean
  selected: boolean
  onClick: () => void
  onDoubleClick: () => void
  onEdit: () => void
}) {
  const { t } = usePreferences()
  const meta = protocolMeta[asset.protocol]
  const Icon = protocolIcons[asset.protocol]

  return (
    <div
      className={cn(
        "group relative rounded-lg border border-transparent transition hover:bg-[var(--surface-hover)] focus-within:ring-2 focus-within:ring-[var(--accent)]",
        selected && !active && "bg-[var(--surface-hover)]",
        active && "border-[var(--border-strong)] bg-[var(--accent-soft)]",
      )}
    >
      <button type="button" onClick={onClick} onDoubleClick={onDoubleClick} onKeyDown={(event) => {
        if (event.key !== "Enter") return
        event.preventDefault()
        event.stopPropagation()
        if (!event.repeat) onDoubleClick()
      }} aria-label={asset.name + " " + asset.host + ":" + asset.port} title={t(drawer ? "connect" : "doubleClickConnect")} className={cn(
        "grid w-full items-center gap-2 rounded-lg text-left outline-none",
        drawer ? "grid-cols-[28px_minmax(0,1fr)_auto] p-2 pr-10" : "grid-cols-[28px_minmax(0,1fr)] p-1.5 pr-8",
      )}>
        <span className={cn("grid size-7 place-items-center rounded-md", meta.color, meta.surface)}><Icon className="size-3.5" /></span>
        <span className="min-w-0">
          <span className="block text-xs font-medium text-[var(--foreground)]"><AssetName name={asset.name} /></span>
          <span title={asset.host + ":" + asset.port} className="block truncate font-mono text-[10px] text-[var(--subtle)]">{asset.host}:{asset.port}</span>
        </span>
        {drawer && <ArrowRight className="size-4 text-[var(--accent)]" />}
      </button>
      <button
        type="button"
        onClick={onEdit}
        className={cn(
          "absolute top-1/2 grid -translate-y-1/2 place-items-center rounded-md text-[var(--muted)] [@media(hover:hover)]:opacity-0 outline-none transition-opacity hover:bg-[var(--surface)] hover:text-[var(--foreground)] group-hover:opacity-100 focus-visible:ring-2 focus-visible:ring-[var(--accent)] group-focus-within:opacity-100",
          drawer ? "right-0 size-10" : "right-1 size-6",
        )}
        aria-label={t("editAsset")}
        aria-description={asset.name}
        title={t("editAsset")}
      >
        <Pencil className="size-3.5" />
      </button>
    </div>
  )
}
