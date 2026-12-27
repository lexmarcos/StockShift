import { useState } from "react"

import { Button } from "@/components/ui/button"
import type { OldDebtView } from "@/types/api"
import { formatDay } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"

import {
  deadlineWords,
  isOwing,
  oldDebtStateWords,
} from "../utils/old-debt-words"
import { OldDebtLines } from "./old-debt-lines"

/** What is still owed; the whole balance once paid or voided. */
function Amount({ debt }: { debt: OldDebtView }) {
  const partly = isOwing(debt) && debt.open_cents < debt.amount_cents
  return (
    <span className="flex shrink-0 flex-col items-end gap-0.5 tabular-nums">
      <span className="text-base">
        {formatBrl(isOwing(debt) ? debt.open_cents : debt.amount_cents)}
      </span>
      {partly && (
        <span className="text-sm text-muted-foreground">
          de {formatBrl(debt.amount_cents)}
        </span>
      )}
    </span>
  )
}

function Facts({ debt }: { debt: OldDebtView }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="text-base font-medium">Dívida antiga</span>
      <span className="text-sm text-muted-foreground tabular-nums">
        saldo em {formatDay(debt.as_of)} · {debt.store.name}
      </span>
      <span className="text-sm text-muted-foreground tabular-nums">
        {deadlineWords(debt.due_on)}
      </span>
      <span className="text-sm font-medium">{oldDebtStateWords(debt)}</span>
      {debt.voided?.reason && (
        <span className="text-sm break-words">
          Motivo: {debt.voided.reason}
        </span>
      )}
      {debt.note && (
        <span className="text-sm break-words whitespace-pre-line">
          {debt.note}
        </span>
      )}
    </span>
  )
}

/**
 * An old debt as a row of the customer's fiado: what is still owed, the
 * balance's day, store, deadline and state in words; "Ver a ficha" opens
 * the card's lines in place. `onVoid` offers "Anular", only while nothing
 * was paid (the API refuses it after).
 *
 * @example <OldDebtItem debt={debt} onVoid={() => start(debt)} />
 */
export function OldDebtItem(props: {
  debt: OldDebtView
  onVoid: (() => void) | null
}) {
  const { debt } = props
  const [opened, setOpened] = useState(false)
  const voidable = isOwing(debt) && debt.paid_cents === 0
  const day = formatDay(debt.as_of)
  return (
    <li className="flex flex-col gap-3 border-b px-4 py-3 last:border-b-0">
      <div className="flex items-start gap-3">
        <Facts debt={debt} />
        <Amount debt={debt} />
      </div>
      <div className="flex flex-wrap gap-2 empty:hidden">
        {debt.lines.length > 0 && (
          <Button
            variant="outline"
            aria-expanded={opened}
            onClick={() => setOpened((was) => !was)}
          >
            {opened ? "Fechar a ficha" : "Ver a ficha"}
          </Button>
        )}
        {voidable && props.onVoid && (
          <Button
            variant="outline"
            aria-label={`Anular dívida antiga de ${day}`}
            onClick={props.onVoid}
          >
            Anular
          </Button>
        )}
      </div>
      {opened && (
        <OldDebtLines openingCents={debt.opening_cents} lines={debt.lines} />
      )}
    </li>
  )
}
