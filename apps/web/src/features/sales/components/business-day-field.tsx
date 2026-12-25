import { useId, useState } from "react"

import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { formatDay } from "@/utils/expiry"

import {
  businessDayProblem,
  businessDayRange,
  daysAgoWords,
} from "../utils/business-day"

type Props = {
  /** The open field's label: "Data da venda". */
  label: string
  /** The day picked; undefined = today. */
  day: string | undefined
  today: string
  /** Said while the day is a past one, after "em 20/12/2026 (há 5 dias)". */
  pastWords: (when: string) => string
  disabled?: boolean
  onChange: (day: string | undefined) => void
}

/**
 * When it happened: one quiet line, "Data: Hoje", with "Mudar data" for a
 * sale or a payment typed in later. Open, it is a date field from 60 days
 * back to today, says plainly that the day is not today, and goes back with
 * "Usar hoje".
 *
 * @example <BusinessDayField label="Data da venda" day={draft.soldOn} today={today} pastWords={(when) => `Esta venda vai ser registrada ${when}, não hoje.`} onChange={setDay} />
 */
export function BusinessDayField(props: Props) {
  const [opened, setOpened] = useState(false)
  const isToday = props.day === undefined || props.day === props.today
  if (isToday && (!opened || props.disabled))
    return (
      <div className="flex flex-wrap items-center gap-x-3">
        <p className="text-base">
          <span className="text-muted-foreground">Data: </span>
          Hoje
        </p>
        {!props.disabled && (
          <Button variant="ghost" onClick={() => setOpened(true)}>
            Mudar data
          </Button>
        )}
      </div>
    )
  return <OpenField {...props} onClose={() => setOpened(false)} />
}

function OpenField(props: Props & { onClose: () => void }) {
  const id = useId()
  const { day, today } = props
  const range = businessDayRange(today)
  const problem = businessDayProblem(day, today)
  const past = day !== undefined && day !== today && problem === null
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{props.label}</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          type="date"
          min={range.earliest}
          max={range.latest}
          value={day ?? today}
          disabled={props.disabled}
          aria-invalid={problem !== null || undefined}
          aria-describedby={`${id}-said`}
          onChange={({ target }) =>
            props.onChange(target.value === today ? undefined : target.value)
          }
        />
        {!props.disabled && (
          <Button
            variant="outline"
            size="lg"
            onClick={() => {
              props.onChange(undefined)
              props.onClose()
            }}
          >
            Usar hoje
          </Button>
        )}
      </div>
      <div id={`${id}-said`} aria-live="polite">
        {problem && <FieldError>{problem}</FieldError>}
        {past && (
          <p className="text-base font-medium">
            {props.pastWords(
              `em ${formatDay(day)} (${daysAgoWords(day, today)})`
            )}
          </p>
        )}
      </div>
    </div>
  )
}
