import type { OldDebtLineView } from "@/types/api"
import { formatDay } from "@/utils/expiry"
import { formatBrl, formatSignedBrl } from "@/utils/money"

import { runningBalances } from "../utils/old-debt-card"

const KINDS = { purchase: "Compra", payment: "Pagamento" } as const

function lineTitle(line: OldDebtLineView): string {
  return line.description ?? KINDS[line.kind]
}

/** The kind in words (never only by the sign), then the day. */
function lineContext(line: OldDebtLineView): string {
  const day = line.happened_on ? formatDay(line.happened_on) : "Sem data"
  return line.description ? `${KINDS[line.kind]} · ${day}` : day
}

function Row(props: {
  title: string
  context: string | null
  amount: string
  balance: string | null
}) {
  return (
    <li className="flex items-start justify-between gap-3 border-b px-4 py-3 last:border-b-0">
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-base break-words">{props.title}</span>
        {props.context && (
          <span className="text-sm text-muted-foreground tabular-nums">
            {props.context}
          </span>
        )}
      </span>
      <span className="flex shrink-0 flex-col items-end gap-0.5 tabular-nums">
        <span className="text-base">{props.amount}</span>
        {props.balance && (
          <span className="text-sm text-muted-foreground">{props.balance}</span>
        )}
      </span>
    </li>
  )
}

/**
 * A paper card's purchases and payments in its order, each with the
 * balance after it; first, what was already owed before them.
 *
 * @example <OldDebtLines openingCents={debt.opening_cents} lines={debt.lines} />
 */
export function OldDebtLines(props: {
  openingCents: number
  /** Where the opening amount came from, when the file says. */
  openingNote?: string | null
  lines: readonly OldDebtLineView[]
}) {
  const balances = runningBalances(props.openingCents, props.lines)
  return (
    <ul
      aria-label="Linhas da ficha"
      className="flex flex-col overflow-hidden rounded-2xl border"
    >
      {props.openingCents > 0 && (
        <Row
          title="Já devia antes da primeira linha"
          context={props.openingNote ?? null}
          amount={formatBrl(props.openingCents)}
          balance={null}
        />
      )}
      {props.lines.map((line, at) => (
        <Row
          // A card's lines have no id and never change order.
          key={at}
          title={lineTitle(line)}
          context={lineContext(line)}
          amount={`${line.kind === "purchase" ? "+" : "−"} ${formatBrl(line.amount_cents)}`}
          balance={`saldo ${formatSignedBrl(balances[at] ?? 0)}`}
        />
      ))}
    </ul>
  )
}
