import { useId } from "react"

import { ResponsiveSelect } from "@/components/responsive-select/responsive-select"
import { Label } from "@/components/ui/label"
import type { StoreRef } from "@/types/api"

/**
 * Where a transfer goes: any active store of the company but the origin
 * (also stores she can't reach). With one choice there's nothing to pick:
 * it says which.
 *
 * @example <DestinationPicker stores={others} value={draft.toStoreId} onChange={setTo} />
 */
export function DestinationPicker(props: {
  stores: readonly StoreRef[]
  value: string | null
  onChange: (storeId: string) => void
}) {
  const id = useId()
  const [only] = props.stores
  if (props.stores.length === 1 && only)
    return (
      <p className="text-base">
        <span className="text-muted-foreground">Vai para: </span>
        {only.name}
      </p>
    )
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>Vai para</Label>
      <ResponsiveSelect
        id={id}
        options={props.stores.map((s) => ({ value: s.id, label: s.name }))}
        value={props.value}
        placeholder="Escolha a loja"
        onValueChange={(next) => {
          if (next) props.onChange(next)
        }}
      />
    </div>
  )
}
