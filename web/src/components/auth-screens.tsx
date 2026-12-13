import { useState, type FormEvent } from "react"
import { KeyRound, LoaderCircle } from "lucide-react"

import { PreferenceControls } from "@/components/preference-controls"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { api, startOIDC, type OIDCProvider } from "@/lib/api"
import { usePreferences } from "@/lib/preferences"
import { cn } from "@/lib/utils"

const loginButtonClass = "h-11 sm:h-11 text-sm font-semibold shadow-none"

export function LoadingScreen({ message, error, onRetry }: { message: string; error: boolean; onRetry?: () => void }) {
  const { t } = usePreferences()
  return (
    <main className="grid h-dvh place-items-center bg-[var(--background)] text-[var(--foreground)]">
      <div className="grid justify-items-center gap-3">
        <p className={cn("text-sm", error ? "text-[var(--danger)]" : "text-[var(--muted)]")}>{message}</p>
        {error && onRetry && <Button variant="outline" onClick={onRetry}>{t("retry")}</Button>}
      </div>
    </main>
  )
}

export function LoginScreen({ onAuthenticated, password, providers, proxyJWT, callbackError }: {
  onAuthenticated: () => Promise<void>
  password: boolean
  providers: OIDCProvider[]
  proxyJWT?: boolean
  callbackError?: string
}) {
  const { t } = usePreferences()
  const [pending, setPending] = useState<string>()
  const [error, setError] = useState("")
  const providerOptions = proxyJWT ? [] : providers
  const showPassword = password && !proxyJWT

  const authenticate = async (method: string, action: () => Promise<void>, errorKey: "invalidPassword" | "oidcLoginFailed" = "oidcLoginFailed") => {
    if (pending) return
    setPending(method)
    setError("")
    try {
      await action()
    } catch {
      setError(t(errorKey))
    } finally {
      setPending(undefined)
    }
  }

  const login = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    void authenticate("password", async () => {
      await api.login(String(values.get("username") ?? ""), String(values.get("password") ?? ""))
      await onAuthenticated()
    }, "invalidPassword")
  }

  return (
    <main className="app-shell flex min-h-dvh flex-col bg-[var(--background)] text-[var(--foreground)]">
      <header className="flex h-12 short:h-10 shrink-0 items-center justify-end gap-2 px-4">
        <PreferenceControls />
      </header>
      <div className="grid flex-1 place-items-center px-6 pt-6 pb-14 short:px-4 short:pt-0 short:pb-2">
        <section aria-labelledby="login-title" className={cn(
          "w-full min-w-0 max-w-[21rem]",
          showPassword && providerOptions.length > 0 && "short:min-[32rem]:grid short:min-[32rem]:max-w-xl grid-cols-2 gap-x-6",
        )}>
          <div className="col-span-full mb-7 short:mb-2.5 flex items-center gap-3">
            <img src="/icon.svg" alt="" width={40} height={40} className="short:size-8 rounded-[10px] ring-1 ring-[var(--border-strong)]" />
            <h1 id="login-title" className="text-2xl short:text-lg leading-tight font-semibold tracking-[-0.03em] text-balance">{t("signInTitle")}</h1>
          </div>
          {showPassword && (
            <form onSubmit={login} className="grid gap-3.5 short:gap-2">
              <div className="grid gap-1.5 short:gap-0.5">
                <label htmlFor="login-username" className="text-sm font-medium">{t("username")}</label>
                <Input id="login-username" name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off"
                  spellCheck={false} enterKeyHint="next" required className="h-11 sm:h-11 sm:text-base border-[var(--border-strong)] text-base shadow-none" />
              </div>
              <div className="grid gap-1.5 short:gap-0.5">
                <label htmlFor="login-password" className="text-sm font-medium">{t("password")}</label>
                <Input id="login-password" name="password" type="password" autoComplete="current-password"
                  enterKeyHint="go" required className="h-11 sm:h-11 sm:text-base border-[var(--border-strong)] text-base shadow-none" />
              </div>
              <Button type="submit" className={cn(loginButtonClass, "mt-1")} disabled={pending !== undefined}>
                {pending === "password" ? t("signingIn") : t("signIn")}
              </Button>
            </form>
          )}
          {providerOptions.length > 0 && (
            <div>
              {showPassword && (
                <p id="provider-options-label" className="my-4 short:my-2 flex items-center gap-3 text-xs text-[var(--muted)] before:h-px before:flex-1 before:bg-[var(--border-strong)] after:h-px after:flex-1 after:bg-[var(--border-strong)]">
                  {t("orSignInWith")}
                </p>
              )}
              <ul aria-labelledby={showPassword ? "provider-options-label" : undefined} className="grid gap-2.5">
                {providerOptions.map(({ id, name }) => {
                  const method = `oidc-${id}`
                  const signingIn = pending === method
                  return (
                    <li key={id} className="min-w-0">
                      <Button type="button" variant="outline"
                        aria-busy={signingIn || undefined}
                        className="h-auto min-h-11 sm:h-auto w-full bg-[var(--panel)] px-3 py-2 text-center text-sm whitespace-normal shadow-none motion-reduce:transition-none motion-reduce:active:translate-y-0"
                        disabled={pending !== undefined} onClick={() => void authenticate(method, () => startOIDC(id))}>
                        {signingIn
                          ? <LoaderCircle aria-hidden="true" className="size-4 shrink-0 text-[var(--accent)] motion-safe:animate-spin" />
                          : <KeyRound aria-hidden="true" className="size-4 shrink-0 text-[var(--muted)]" />}
                        <span className="min-w-0 [overflow-wrap:anywhere]">{t("signInWithProvider", { provider: name })}</span>
                      </Button>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
          {proxyJWT && (
            <Button type="button" className={cn(loginButtonClass, "w-full")} disabled={pending !== undefined}
              onClick={() => void authenticate("proxy", onAuthenticated)}>
              {pending === "proxy" ? t("signingIn") : t("signIn")}
            </Button>
          )}
          {(error || callbackError) && <p role="alert" className="col-span-full mt-4 text-sm text-[var(--danger)]">{error || callbackError}</p>}
        </section>
      </div>
    </main>
  )
}
