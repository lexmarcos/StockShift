import { Cancel01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useEffect } from "react"

import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { ApiError } from "@/lib/api-client"
import type { UnitDetail } from "@/types/api"
import { companyToday } from "@/utils/expiry"
import { variantTitle } from "@/utils/variant-words"

import { useUnit } from "../api/get-unit"
import {
  unitConflictWords,
  type UnitConflict,
  type UnitConflictReason,
} from "../utils/describe-inventory-error"
import { notExpiredWords } from "../utils/expired-write-off"

/**
 * Why a unit can't leave from `storeId`, read from the unit itself before
 * sending (the API checks again and answers 409 with the same reasons).
 *
 * @example unitBlock(unit, "store-natal") // "sold" | "other-store" | … | null
 */
export function unitBlock(
  unit: UnitDetail,
  storeId: string
): UnitConflictReason | null {
  if (unit.status === "sold") return "sold"
  if (unit.status === "written_off") return "written-off"
  if (unit.status === "in_transit") return "in-transit"
  if (unit.store?.id !== storeId) return "other-store"
  return null
}

/**
 * One scanned label in "Dar baixa em várias" or "Nova transferência": what
 * it is, or why it can't leave (in words), and "Tirar da lista".
 *
 * @example <BatchUnitRow code="7K3QX9A" storeId={storeId} conflict={null} onBlock={…} onRemove={…} />
 */
export function BatchUnitRow(props: {
  code: string
  storeId: string
  /** Why the API refused this code (409 or 404), when the last try named it. */
  conflict: UnitConflict | null
  /** The reason is "Vencido": a unit that hasn't expired says so. */
  leavesAsExpired?: boolean
  onBlock: (code: string, blocked: boolean) => void
  /** "Tirar da lista"; absent while the list is locked (a transfer awaiting "Tentar de novo"). */
  onRemove?: () => void
}) {
  const unit = useUnit(props.code)
  const missing = unit.error instanceof ApiError && unit.error.status === 404
  const block = unit.data ? unitBlock(unit.data, props.storeId) : null
  const reason = props.conflict?.reason ?? block ?? (missing ? "missing" : null)
  const problem = reason
    ? unitConflictWords(reason, props.conflict?.until)
    : null
  const warning =
    props.leavesAsExpired && !problem && unit.data
      ? notExpiredWords(unit.data, companyToday())
      : null
  const { onBlock, code } = props
  useEffect(() => {
    onBlock(code, problem !== null)
  }, [onBlock, code, problem])
  return (
    <li className="flex items-center gap-3 border-b px-4 py-2 last:border-b-0">
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-mono text-base tabular-nums">{props.code}</span>
        {unit.isPending ? (
          <Skeleton className="h-4 w-40 motion-reduce:animate-none" />
        ) : (
          unit.data && (
            <span className="truncate text-sm text-muted-foreground">
              {variantTitle(unit.data.variant)}
            </span>
          )
        )}
        {problem && (
          <span className="text-sm font-medium text-destructive">
            {problem[0]?.toUpperCase()}
            {problem.slice(1)}
          </span>
        )}
        {warning && <span className="text-sm font-medium">{warning}</span>}
      </span>
      {props.onRemove && (
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Tirar ${props.code} da lista`}
          onClick={props.onRemove}
        >
          <HugeiconsIcon icon={Cancel01Icon} aria-hidden />
        </Button>
      )}
    </li>
  )
}
