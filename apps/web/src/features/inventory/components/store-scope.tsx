import { Button } from "@/components/ui/button"
import { useCurrentStore } from "@/lib/current-store"

/**
 * Above a list: "Natal" / "Todas as lojas" (pressed = shown) with two or
 * more stores, "Loja: Natal" with one; nothing without a store. The state
 * comes from `useStoreScope`.
 *
 * @example <StoreScope all={scope.all} onShowAll={scope.showAll} />
 */
export function StoreScope({
  all,
  onShowAll,
}: {
  all: boolean
  onShowAll: (all: boolean) => void
}) {
  const { store, stores } = useCurrentStore()
  if (!store) return null
  if (stores.length < 2)
    return (
      <p className="text-base">
        <span className="text-muted-foreground">Loja: </span>
        {store.name}
      </p>
    )
  return (
    <fieldset className="flex flex-wrap gap-2">
      <legend className="sr-only">Lojas mostradas</legend>
      <Button
        variant={all ? "outline" : "secondary"}
        aria-pressed={!all}
        onClick={() => onShowAll(false)}
      >
        {store.name}
      </Button>
      <Button
        variant={all ? "secondary" : "outline"}
        aria-pressed={all}
        onClick={() => onShowAll(true)}
      >
        Todas as lojas
      </Button>
    </fieldset>
  )
}
