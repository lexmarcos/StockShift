import { ArrowLeft01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"

import { monthsAway, monthTitle } from "../utils/report-month"

/**
 * "‹ dezembro de 2026 ›": one month at a time, never past the current one.
 *
 * @example <MonthStepper month="2026-12" current="2026-12" onChange={showMonth} />
 */
export function MonthStepper(props: {
  month: string
  current: string
  onChange: (month: string) => void
}) {
  const before = monthsAway(props.month, -1)
  const after = monthsAway(props.month, 1)
  return (
    <fieldset className="flex items-center gap-2">
      <legend className="sr-only">Mês mostrado</legend>
      <Button
        variant="outline"
        size="icon-lg"
        aria-label={`Mês anterior: ${monthTitle(before)}`}
        onClick={() => props.onChange(before)}
      >
        <HugeiconsIcon icon={ArrowLeft01Icon} aria-hidden />
      </Button>
      <p
        aria-live="polite"
        className="min-w-0 flex-1 text-center text-lg font-medium sm:max-w-56"
      >
        {monthTitle(props.month)}
      </p>
      <Button
        variant="outline"
        size="icon-lg"
        aria-label={`Próximo mês: ${monthTitle(after)}`}
        disabled={props.month >= props.current}
        onClick={() => props.onChange(after)}
      >
        <HugeiconsIcon icon={ArrowRight01Icon} aria-hidden />
      </Button>
    </fieldset>
  )
}
