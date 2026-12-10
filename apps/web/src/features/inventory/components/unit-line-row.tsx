import type { ReactNode } from "react"

import type { UnitLine } from "@/types/api"

import { variantTitle } from "../utils/variant-words"

/**
 * One unit as a document lists it: its code, the product and the lot,
 * plus what the screen says about it (`note`, in words).
 *
 * @example <UnitLineRow unit={line} note="Está no estoque de outra loja" />
 */
export function UnitLineRow(props: {
  unit: UnitLine
  /** Hide the product when the list is already grouped by it. */
  showProduct?: boolean
  note?: ReactNode
}) {
  const { unit } = props
  return (
    <li className="flex flex-col gap-0.5 border-b px-4 py-2 last:border-b-0">
      <span className="font-mono text-base tabular-nums">{unit.code}</span>
      {(props.showProduct ?? true) && (
        <span className="text-sm text-muted-foreground">
          {variantTitle(unit.variant)}
          {unit.lot.code && ` · Lote ${unit.lot.code}`}
        </span>
      )}
      {props.note && <span className="text-sm font-medium">{props.note}</span>}
    </li>
  )
}
