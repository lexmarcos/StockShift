import { useId } from "react"

import { ResponsiveSelect } from "@/components/responsive-select/responsive-select"
import { Label } from "@/components/ui/label"
import { activeStores } from "@/lib/reachable-stores"
import type { Store } from "@/types/api"

type StorePickerProps = {
  stores: readonly Store[]
  value: string | null
  onChange: (value: string) => void
  label?: string
  disabled?: boolean
}

/**
 * Which store a document is about (the entry's, the write-off's, the
 * transfer's origin), from the stores in use; it starts on the current
 * store. With one store only, there's nothing to pick: it says which one.
 *
 * @example <StorePicker stores={stores} value={draft.storeId} label="Loja que recebeu" onChange={pick} />
 */
export function StorePicker({
  stores,
  value,
  onChange,
  label = "Loja",
  disabled,
}: StorePickerProps) {
  const id = useId()
  const active = activeStores(stores)
  const [only] = active
  if (active.length === 1 && only)
    return (
      <p className="text-base">
        <span className="text-muted-foreground">{label}: </span>
        {only.name}
      </p>
    )
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <ResponsiveSelect
        id={id}
        options={active.map((store) => ({
          value: store.id,
          label: store.name,
        }))}
        value={value}
        placeholder="Escolha a loja"
        disabled={disabled}
        onValueChange={(next) => {
          if (next) onChange(next)
        }}
      />
    </div>
  )
}
