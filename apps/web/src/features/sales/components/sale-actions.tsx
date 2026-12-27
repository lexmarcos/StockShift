import { QrCodeIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import { Button } from "@/components/ui/button"
import { formatBrl } from "@/utils/money"

import type { SaleCharges } from "../hooks/use-sale-charges"

type Props = {
  charges: SaleCharges
  /** Sent with no answer: only the same request may go again. */
  locked: boolean
  pending: boolean
  pendingLabel: string
  onScan: () => void
  /** The main button: charges the card that waits, or finishes the sale. */
  onGoOn: () => void
}

function mainLabel({ locked, charges }: Props): string {
  if (locked) return "Tentar de novo"
  if (!charges.next) return "Finalizar venda"
  const { amountCents } = charges.next
  // No amount typed yet: the tap says so.
  return amountCents > 0 ? `Cobrar ${formatBrl(amountCents)}` : "Cobrar cartão"
}

/**
 * What the bottom of "Nova venda" does now, one main button at a time:
 * answer a charge, charge the next card (where InfinitePay's app is), or
 * finish the sale.
 *
 * @example <SaleActions charges={charges} locked={false} pending={false} pendingLabel="Finalizando" onScan={scan} onGoOn={send} />
 */
export function SaleActions(props: Props) {
  const { unanswered } = props.charges
  if (unanswered)
    return (
      <Button size="lg" onClick={unanswered.onAnswer}>
        {unanswered.opened ? "Responder cobrança" : "Continuar cobrança"}
      </Button>
    )
  return (
    <div className="grid grid-cols-2 gap-2">
      {!props.locked && (
        <Button variant="outline" size="lg" onClick={props.onScan}>
          <HugeiconsIcon
            icon={QrCodeIcon}
            data-icon="inline-start"
            aria-hidden
          />
          Ler etiquetas
        </Button>
      )}
      <div className={props.locked ? "col-span-2 grid" : "grid"}>
        <PendingButton
          pending={props.pending}
          label={mainLabel(props)}
          pendingLabel={props.pendingLabel}
          onClick={props.onGoOn}
        />
      </div>
    </div>
  )
}
