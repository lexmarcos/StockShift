import { Cancel01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"
import { formatBrl } from "@/utils/money"

import type { SaleDraftLine } from "../utils/sale-draft"
import { SaleLineText } from "./sale-line-text"

/**
 * The units read so far, newest last, each with its price and "Tirar da
 * venda" (absent while the draft is locked awaiting "Tentar de novo").
 *
 * @example <SaleLines lines={draft.lines} onRemove={(code) => change((d) => removeSaleLine(d, code))} />
 */
export function SaleLines(props: {
  lines: readonly SaleDraftLine[]
  onRemove?: (code: string) => void
}) {
  if (props.lines.length === 0)
    return (
      <p className="rounded-2xl border border-dashed px-4 py-6 text-base text-muted-foreground">
        Leia a etiqueta de cada item. Uma etiqueta lida duas vezes conta uma vez
        só.
      </p>
    )
  return (
    <ul
      aria-label="Itens da venda"
      className="flex flex-col overflow-hidden rounded-2xl border"
    >
      {props.lines.map((line) => (
        <li
          key={line.code}
          className="flex items-center gap-3 border-b px-4 py-2 last:border-b-0"
        >
          <SaleLineText
            variant={line.variant}
            code={line.code}
            lot={line.lot}
          />
          <span className="shrink-0 text-base tabular-nums">
            {formatBrl(line.priceCents)}
          </span>
          {props.onRemove && (
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Tirar ${line.code} da venda`}
              onClick={() => props.onRemove?.(line.code)}
            >
              <HugeiconsIcon icon={Cancel01Icon} aria-hidden />
            </Button>
          )}
        </li>
      ))}
    </ul>
  )
}
