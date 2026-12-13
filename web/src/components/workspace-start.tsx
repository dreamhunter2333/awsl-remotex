import { ArrowRight, Plus, Search, SquareTerminal } from "lucide-react"

import { Button } from "@/components/ui/button"
import type { Asset } from "@/lib/api"
import { displayGroup, protocolMeta } from "@/lib/assets"
import { usePreferences } from "@/lib/preferences"

export function WorkspaceStart({ asset, hasAssets, onAdd, onFind, onConnect }: {
  asset?: Asset
  hasAssets: boolean
  onAdd: () => void
  onFind: () => void
  onConnect: (asset: Asset) => void
}) {
  const { t } = usePreferences()
  return (
    <div data-local-keyboard className="flex h-full overflow-auto p-6 short:px-5 short:py-3">
      {asset ? (
        <section className="m-auto w-full min-w-0 max-w-md">
          <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
            <span className={protocolMeta[asset.protocol].color}>{protocolMeta[asset.protocol].label}</span>
            <span className="truncate">{displayGroup(asset.group, t("defaultGroup"))}</span>
          </div>
          <h1 className="mt-2 mb-6 text-2xl short:mt-1 short:mb-2.5 short:text-lg font-semibold tracking-tight [overflow-wrap:anywhere]">{asset.name}</h1>
          <dl className="divide-y divide-[var(--border)] border-y border-[var(--border)] text-sm">
            {([["host", asset.host], ["port", asset.port], ["username", asset.username]] as const).map(([key, value]) => value && (
              <div key={key} className="grid grid-cols-[6rem_1fr] gap-2 py-3 short:py-1.5">
                <dt className="text-[var(--muted)]">{t(key)}</dt>
                <dd className="font-mono [overflow-wrap:anywhere]">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-6 short:mt-3 flex flex-wrap items-center gap-4">
            <Button onClick={() => onConnect(asset)}>{t("connect")}<ArrowRight className="size-4" /></Button>
            <span className="hidden text-xs text-[var(--muted)] sm:block">{t("doubleClickConnect")}</span>
          </div>
        </section>
      ) : (
        <section className="m-auto text-center">
          <SquareTerminal className="mx-auto mb-4 size-9 text-[var(--accent)]" strokeWidth={1.5} />
          <h1 className="text-xl font-semibold tracking-tight">{t(hasAssets ? "chooseAsset" : "addFirstAsset")}</h1>
          <p className="mt-2 mb-5 text-sm text-[var(--muted)]">{t(hasAssets ? "connectHint" : "firstAssetHint")}</p>
          {hasAssets
            ? <Button onClick={onFind} aria-controls="asset-sidebar"><Search className="size-4" />{t("findAsset")}</Button>
            : <Button onClick={onAdd}><Plus className="size-4" />{t("addAsset")}</Button>}
        </section>
      )}
    </div>
  )
}
