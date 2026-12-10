import { useId } from "react"

import { ResponsiveSelect } from "@/components/responsive-select/responsive-select"
import { Label } from "@/components/ui/label"
import { useCurrentStoreIfAny, type CurrentStore } from "@/lib/current-store"
import { useShowToast } from "@/lib/toasts"
import { cn } from "@/lib/utils"

/**
 * Whether there is a store to switch to: a current store and another one
 * in use. False outside the shell.
 *
 * @example offersStoreSwitch(useCurrentStoreIfAny()) // true with Natal and Janduís
 */
export function offersStoreSwitch(current: CurrentStore | null): boolean {
  return current?.store != null && current.stores.length > 1
}

/**
 * "Loja: Natal", switchable from any screen: in the page header on phones
 * and tablets (`Page`, never near the bottom-pinned actions), in the
 * sidebar header on desktop. The OS picker on touch, a select with a mouse
 * (Mobile first table). Nothing with one store or none, nor outside the
 * shell. The page stays; its store-scoped data follows.
 *
 * @example <StoreSwitcher placement="header" />
 */
export function StoreSwitcher({
  placement,
}: {
  placement: "header" | "sidebar"
}) {
  const current = useCurrentStoreIfAny()
  const notify = useShowToast()
  const id = useId()
  if (!offersStoreSwitch(current) || !current?.store) return null
  const { store, stores, setStore } = current
  const switchTo = (storeId: string | null) => {
    const next = stores.find((s) => s.id === storeId)
    if (!next || next.id === store.id) return
    setStore(next.id)
    notify({ tone: "success", title: `Agora na loja ${next.name}` })
  }
  return (
    <div
      className={cn(
        "flex gap-2",
        placement === "header" ? "items-center" : "flex-col"
      )}
    >
      <Label htmlFor={id}>Loja</Label>
      <div className={placement === "header" ? "w-40" : "w-full"}>
        <ResponsiveSelect
          id={id}
          aria-label="Loja atual"
          placeholder="Escolha a loja"
          options={stores.map((s) => ({ value: s.id, label: s.name }))}
          value={store.id}
          onValueChange={switchTo}
        />
      </div>
    </div>
  )
}
