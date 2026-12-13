import { useEffect, useId, useRef } from "react"
import { Clipboard, X } from "lucide-react"

import { Button } from "@/components/ui/button"
import { usePreferences } from "@/lib/preferences"

export function ClipboardDialog({ open, text, notification, onChange, onClose }: {
  open: boolean
  text: string
  notification?: { message: string; succeeded: boolean }
  onChange: (text: string) => void
  onClose: () => void
}) {
  const { t } = usePreferences()
  const titleID = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  return (
    <dialog ref={dialogRef} onClose={onClose} aria-labelledby={titleID} className="m-auto w-[min(520px,calc(100%-2rem))] overflow-y-auto rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] p-0 text-[var(--foreground)] shadow-[0_24px_80px_var(--shadow)] backdrop:bg-[var(--backdrop)]">
      <div className="relative p-5 short:p-3">
        <div className="mb-4 short:mb-2 flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-[var(--border)] bg-[var(--accent-soft)] text-[var(--accent)]"><Clipboard className="size-4" /></span>
          <div className="min-w-0 flex-1">
            <h2 id={titleID} className="text-sm font-semibold">{t("clipboard")}</h2>
            <p className="mt-0.5 text-[11px] leading-4 text-[var(--muted)]">{t("clipboardDescription")}</p>
          </div>
          <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label={t("close")}><X className="size-4" /></Button>
        </div>
        <textarea
          autoFocus
          value={text}
          onChange={(event) => onChange(event.target.value)}
          placeholder={t("clipboardPlaceholder")}
          aria-label={t("clipboard")}
          className="block min-h-48 w-full resize-y short:min-h-20 short:h-[clamp(5rem,100dvh-10.5rem,12rem)] rounded-xl border border-[var(--border)] bg-[var(--input)] p-3 font-mono text-xs leading-5 text-[var(--foreground)] outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] placeholder:text-[var(--subtle)]"
        />
        <div className="mt-2 flex items-center justify-between gap-3 text-xs text-[var(--subtle)]">
          <span role={notification?.succeeded === false ? "alert" : "status"} className={notification?.succeeded === false ? "text-[var(--danger)]" : ""}>
            {notification?.message}
          </span>
          <span className="shrink-0 font-mono tabular-nums">{t("clipboardCharacters", { count: text.length })}</span>
        </div>
      </div>
    </dialog>
  )
}
