import { useState } from "react"

import { Button } from "@/components/ui/button"
import { formatBrl } from "@/utils/money"
import { unitCount } from "@/utils/variant-words"

import { saleSubtotal, type SaleDraft } from "../utils/sale-draft"

/**
 * "Nova venda" opened on a sale she had started before: says so, with the
 * way to start another. Gone once she goes on with it (its items change) or
 * while it can't be dropped (`locked`: waiting for an answer).
 *
 * @example <ReopenedSaleNotice draft={draft} locked={false} onDiscard={charges.onDiscard} />
 */
export function ReopenedSaleNotice(props: {
  draft: SaleDraft
  locked: boolean
  /** Asks first, about the money too when a card was charged. */
  onDiscard: () => void
}) {
  const { draft } = props
  const [found] = useState(draft)
  const same =
    draft.idempotencyKey === found.idempotencyKey &&
    draft.lines.length === found.lines.length
  if (props.locked || !same || draft.lines.length === 0) return null
  return (
    <section
      aria-label="Venda já começada"
      className="flex flex-col gap-3 rounded-2xl border px-4 py-3"
    >
      <p className="text-base font-medium">
        Você já tinha começado esta venda: {unitCount(draft.lines.length)},{" "}
        {formatBrl(saleSubtotal(draft))}.
      </p>
      <Button
        variant="outline"
        size="lg"
        className="self-start"
        onClick={props.onDiscard}
      >
        Descartar e começar outra
      </Button>
    </section>
  )
}
