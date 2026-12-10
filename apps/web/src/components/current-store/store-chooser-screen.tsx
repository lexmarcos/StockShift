import { StockShiftLogo } from "@/components/brand/stockshift-logo"
import { Button } from "@/components/ui/button"
import { useLogout } from "@/lib/auth"
import type { Store } from "@/types/api"

type StoreChooserScreenProps = {
  stores: readonly Store[]
  onChoose: (storeId: string) => void
}

/**
 * Full screen right after login (and whenever the remembered store is no
 * longer hers) for someone with two or more stores: which one she is in
 * today. One big button per store; then the page she asked for opens.
 * "Sair" is the way out for the wrong account.
 *
 * @example <StoreChooserScreen stores={stores} onChoose={choose} />
 */
export function StoreChooserScreen({
  stores,
  onChoose,
}: StoreChooserScreenProps) {
  const logout = useLogout()
  return (
    <main className="mx-auto flex min-h-svh w-full max-w-sm flex-col gap-10 px-6 pt-[max(--spacing(10),env(safe-area-inset-top))] pb-[max(--spacing(6),env(safe-area-inset-bottom))] md:justify-center">
      <title>Escolha a loja · StockShift</title>
      <StockShiftLogo />
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-medium tracking-tight">
          Em qual loja você está?
        </h1>
        <p className="text-base text-muted-foreground">
          Dá para trocar depois, em qualquer tela.
        </p>
      </div>
      {/* Thumb reach: the choices sit at the bottom on phones. */}
      <div className="mt-auto flex flex-col gap-6 md:mt-0">
        <ul aria-label="Suas lojas" className="flex flex-col gap-2">
          {stores.map((store) => (
            <li key={store.id} className="flex flex-col">
              <Button
                size="lg"
                variant="outline"
                onClick={() => onChoose(store.id)}
              >
                {store.name}
              </Button>
            </li>
          ))}
        </ul>
        <Button
          variant="ghost"
          size="lg"
          disabled={logout.isPending}
          onClick={() => logout.mutate()}
        >
          Sair
        </Button>
      </div>
    </main>
  )
}
