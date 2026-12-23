import { PackageReceiveIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"
import type { VariantRef } from "@/types/api"

import { useCanReceiveStock, useOpenEntryWith } from "../hooks/use-open-entry"

/**
 * "Dar entrada" under a variation on the product's page: puts it in the
 * entry (one unit, or nothing when it is already a line) and opens it.
 * Nothing without `stock.manage` or a store in use. Composed in by
 * `app/routes` (the catalog doesn't know about stock).
 *
 * @example <AddToEntryButton variant={kaiak25} subject="Kaiak · 25 ml" />
 */
export function AddToEntryButton(props: {
  variant: VariantRef
  subject: string
}) {
  const canReceive = useCanReceiveStock()
  const openEntryWith = useOpenEntryWith()
  if (!canReceive) return null
  return (
    <Button
      variant="outline"
      className="self-start"
      aria-label={`Dar entrada de ${props.subject}`}
      onClick={() => openEntryWith(props.variant)}
    >
      <HugeiconsIcon
        icon={PackageReceiveIcon}
        data-icon="inline-start"
        aria-hidden
      />
      Dar entrada
    </Button>
  )
}
