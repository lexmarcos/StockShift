import type { ReactNode } from "react"

import type { InstallmentView } from "@/types/api"
import { formatDay } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"

import { installmentStateWords } from "../utils/installment-words"

/**
 * One installment as a row: its name ("Parcela 2 de 3"), optional context
 * (the sale it belongs to), the due date and where it stands in words;
 * the amount on the right. Shared by the sale page and the customer's
 * fiado.
 *
 * @example <InstallmentItem title="Parcela 1 de 3" installment={installment} />
 */
export function InstallmentItem(props: {
  title: string
  context?: ReactNode
  installment: InstallmentView
}) {
  const { installment } = props
  return (
    <li className="flex items-start gap-3 border-b px-4 py-3 last:border-b-0">
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-base font-medium">{props.title}</span>
        {props.context}
        <span className="text-sm text-muted-foreground tabular-nums">
          Vencimento {formatDay(installment.due_on)}
        </span>
        <span className="text-sm font-medium">
          {installmentStateWords(installment)}
        </span>
      </span>
      <span className="shrink-0 text-base tabular-nums">
        {formatBrl(installment.amount_cents)}
      </span>
    </li>
  )
}
