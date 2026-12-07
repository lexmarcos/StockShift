import { Link } from "react-router"

import { StockShiftLogo } from "@/components/brand/stockshift-logo"
import { SAFE_AREA_BOTTOM } from "@/components/safe-area"
import { buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { LogoutButton } from "@/features/auth/components/logout-button"
import { useUser } from "@/lib/auth"
import { cn } from "@/lib/utils"

// Temporary home until the stock screens and the tab bar exist: proves the
// session works and gives a way out.
export default function HomeRoute() {
  const user = useUser()
  return (
    <div
      className={cn(
        "flex min-h-svh flex-col px-6 pt-[max(--spacing(6),env(safe-area-inset-top))]",
        SAFE_AREA_BOTTOM
      )}
    >
      <title>Início · StockShift</title>
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-10 motion-safe:animate-in motion-safe:duration-500 motion-safe:ease-fluid motion-safe:fade-in md:flex-none">
        <StockShiftLogo />
        <header className="flex flex-col gap-2">
          <p className="text-base text-muted-foreground">Empresa</p>
          <h1 className="text-3xl font-medium tracking-tight">
            {user.company_name}
          </h1>
          <p className="text-base text-muted-foreground">
            Você entrou como {user.display_name} ({user.email}).
          </p>
        </header>
        <p className="text-base">
          Produtos, lotes e depósitos vão aparecer aqui.
        </p>
        {/* Until the "Conta" area exists, its one page is linked from here. */}
        <div className="mt-auto flex flex-col gap-4 md:mt-0 md:flex-row">
          <Link
            to={paths.account.password.getHref()}
            className={buttonVariants({
              variant: "outline",
              size: "lg",
              className: "w-full md:w-auto",
            })}
          >
            Alterar senha
          </Link>
          <LogoutButton />
        </div>
      </main>
    </div>
  )
}
