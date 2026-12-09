import { useId } from "react"

import { ResponsiveSelect } from "@/components/responsive-select/responsive-select"
import { Label } from "@/components/ui/label"
import type { Store } from "@/types/api"

import { ALL_STORES, offersAllStores } from "../utils/store-choice"

type StorePickerProps = {
  stores: readonly Store[]
  value: string | null
  onChange: (value: string) => void
  /** Offer "Todas as lojas" (the stock list), when there are two or more. */
  allowAll?: boolean
  label?: string
}

/**
 * Which store a screen is about, from the stores in use. With one store
 * only, there's nothing to pick: it says which one.
 *
 * @example <StorePicker stores={stores} value={choice} onChange={choose} allowAll />
 */
export function StorePicker({
  stores,
  value,
  onChange,
  allowAll = false,
  label = "Loja",
}: StorePickerProps) {
  const id = useId()
  const active = stores.filter((store) => !store.archived)
  const [only] = active
  if (active.length === 1 && only)
    return (
      <p className="text-base">
        <span className="text-muted-foreground">{label}: </span>
        {only.name}
      </p>
    )
  const options = active.map((store) => ({
    value: store.id,
    label: store.name,
  }))
  if (allowAll && offersAllStores(stores))
    options.unshift({ value: ALL_STORES, label: "Todas as lojas" })
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <ResponsiveSelect
        id={id}
        options={options}
        value={value}
        placeholder="Escolha a loja"
        onValueChange={(next) => {
          if (next) onChange(next)
        }}
      />
    </div>
  )
}
