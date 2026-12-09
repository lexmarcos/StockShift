import { Alert02Icon, WifiDisconnected01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

/**
 * Whole-screen placeholder while the app finds out who is logged in. Shows
 * at once, so a slow network never looks like a blank page.
 *
 * @example if (me.isPending) return <FullScreenLoading />
 */
export function FullScreenLoading() {
  return (
    <output className="flex min-h-svh items-center justify-center">
      <Spinner className="size-6 text-muted-foreground" />
      <span className="sr-only">Carregando</span>
    </output>
  )
}

type FullScreenErrorProps = { message: string; onRetry: () => void }

/**
 * Whole-screen failure with a way forward ("Tentar de novo").
 *
 * @example <FullScreenError message="Sem conexão…" onRetry={refetch} />
 */
export function FullScreenError({ message, onRetry }: FullScreenErrorProps) {
  return (
    <div className="mx-auto flex min-h-svh max-w-sm flex-col items-center justify-center gap-4 px-6 text-center">
      <HugeiconsIcon
        icon={Alert02Icon}
        className="size-6 text-muted-foreground"
        aria-hidden
      />
      <p role="alert" className="text-base">
        {message}
      </p>
      <Button variant="outline" size="lg" onClick={onRetry}>
        Tentar de novo
      </Button>
    </div>
  )
}

/**
 * Whole-screen "no internet" while a check waits for the connection (the
 * installed app opened offline). No button: it continues on its own.
 *
 * @example if (query.fetchStatus === "paused") return <FullScreenOffline />
 */
export function FullScreenOffline() {
  return (
    <div className="mx-auto flex min-h-svh max-w-sm flex-col items-center justify-center gap-4 px-6 text-center">
      <HugeiconsIcon
        icon={WifiDisconnected01Icon}
        className="size-6 text-muted-foreground"
        aria-hidden
      />
      <output className="text-base">
        Sem internet. Confira o Wi-Fi ou os dados móveis: o StockShift continua
        sozinho quando a conexão voltar.
      </output>
    </div>
  )
}
