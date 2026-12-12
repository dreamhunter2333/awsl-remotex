import { registerSW } from "virtual:pwa-register"

const UPDATE_INTERVAL_MS = 15 * 60 * 1000

registerSW({
  immediate: true,
  onNeedReload() {
    if (!document.getElementById("asset-sidebar") || document.querySelector('[role="tabpanel"], dialog[open], form:focus-within')) return
    window.location.reload()
  },
  onRegisteredSW(_swURL, registration) {
    if (!registration) return
    const checkForUpdate = async () => {
      if (registration.installing || !navigator.onLine) return
      try {
        await registration.update()
      } catch {
        return
      }
    }
    window.setInterval(() => void checkForUpdate(), UPDATE_INTERVAL_MS)
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") void checkForUpdate()
    })
  },
})
