import { useState, type FormEvent } from "react"
import { ArrowUpRight, KeyRound } from "lucide-react"

import { PreferenceControls } from "@/components/preference-controls"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { api, startOIDC, type OIDCProvider } from "@/lib/api"
import { usePreferences } from "@/lib/preferences"
import { cn } from "@/lib/utils"

export function LoadingScreen({ message, error }: { message: string; error: boolean }) {
  return (
    <main className="grid h-dvh place-items-center bg-[var(--background)] text-[var(--foreground)]">
      <p className={cn("text-sm", error ? "text-[var(--danger)]" : "text-[var(--muted)]")}>{message}</p>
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
    <main className="flex min-h-dvh flex-col bg-[var(--background)] text-[var(--foreground)]">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--panel)] px-4">
        <span className="flex-1 text-sm font-semibold tracking-[-0.025em]">Awsl RemoteX</span>
        <PreferenceControls />
      </header>
      <div className="grid flex-1 place-items-center bg-[radial-gradient(ellipse_at_50%_15%,var(--accent-soft),transparent_65%)] px-5 py-8 sm:py-12">
        <section aria-labelledby="login-title" className="w-full min-w-0 max-w-[25rem] rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] p-5 shadow-[0_18px_55px_-26px_var(--shadow)] sm:p-8">
          <div className="mb-6 flex items-center gap-3.5">
            <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-[10px] bg-[var(--accent-soft)] text-[var(--accent)]">
              <KeyRound className="size-5" />
            </span>
            <h1 id="login-title" className="text-[26px] leading-tight font-bold tracking-[-0.025em]">{t("signIn")}</h1>
          </div>
          {showPassword && (
            <form onSubmit={login} className="grid gap-3.5">
              <div className="grid gap-1.5">
                <label htmlFor="login-username" className="text-sm font-medium">{t("username")}</label>
                <Input id="login-username" name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required className="h-11 text-base" />
              </div>
              <div className="grid gap-1.5">
                <label htmlFor="login-password" className="text-sm font-medium">{t("password")}</label>
                <Input id="login-password" name="password" type="password" autoComplete="current-password" enterKeyHint="go" required className="h-11 text-base" />
              </div>
              <Button type="submit" className="mt-1 h-11 text-sm" disabled={pending !== undefined}>
                {pending === "password" ? t("signingIn") : t("signIn")}
              </Button>
            </form>
          )}
          {showPassword && providerOptions.length > 0 && (
            <div className="my-5 flex items-center gap-3 text-xs text-[var(--muted)] before:h-px before:flex-1 before:bg-[var(--border)] after:h-px after:flex-1 after:bg-[var(--border)]">
              {t("orSignInWith")}
            </div>
          )}
          {providerOptions.length > 0 && (
            <div className="grid gap-2">
              {providerOptions.map(({ id, name }) => (
                <Button key={id} type="button" variant="outline" className="h-auto min-h-11 justify-between py-2.5 text-left text-sm whitespace-normal"
                  disabled={pending !== undefined} onClick={() => void authenticate(`oidc-${id}`, () => startOIDC(id))}>
                  <span className="min-w-0 [overflow-wrap:anywhere]">{pending === `oidc-${id}` ? t("signingIn") : t("signInWithProvider", { provider: name })}</span>
                  <ArrowUpRight aria-hidden="true" className="size-4 shrink-0 text-[var(--muted)]" />
                </Button>
              ))}
            </div>
          )}
          {proxyJWT && (
            <Button type="button" className="h-11 w-full text-sm" disabled={pending !== undefined}
              onClick={() => void authenticate("proxy", onAuthenticated)}>
              {pending === "proxy" ? t("signingIn") : t("signIn")}
            </Button>
          )}
          {(error || callbackError) && <p role="alert" className="mt-4 text-sm text-[var(--danger)]">{error || callbackError}</p>}
        </section>
      </div>
    </main>
  )
}
