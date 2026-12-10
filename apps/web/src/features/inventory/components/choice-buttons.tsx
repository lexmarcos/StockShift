import { useId } from "react"

import { Button } from "@/components/ui/button"
import {
  FieldDescription,
  FieldError,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"

export type ButtonChoice<T extends string> = {
  value: T
  label: string
  /** What picking it does, shown once picked. */
  description: string
}

/**
 * One of two answers as big toggle buttons (pressed = picked): what
 * happened to units that never arrived, what to do with the missing ones.
 * The picked one says what it does, in words.
 *
 * @example <ChoiceButtons legend="O que aconteceu com elas?" choices={choices} value={missing} onChange={setMissing} />
 */
export function ChoiceButtons<T extends string>(props: {
  legend: string
  choices: ReadonlyArray<ButtonChoice<T>>
  value: T | null
  onChange: (value: T) => void
  error?: string | null
}) {
  const id = useId()
  const picked = props.choices.find((choice) => choice.value === props.value)
  return (
    <FieldSet aria-describedby={`${id}-note`}>
      <FieldLegend variant="label">{props.legend}</FieldLegend>
      <div className="flex flex-col gap-2 sm:flex-row">
        {props.choices.map((choice) => (
          <Button
            key={choice.value}
            aria-pressed={choice.value === props.value}
            variant={choice.value === props.value ? "secondary" : "outline"}
            size="lg"
            className="sm:flex-1"
            onClick={() => props.onChange(choice.value)}
          >
            {choice.label}
          </Button>
        ))}
      </div>
      <div id={`${id}-note`}>
        {props.error ? (
          <FieldError>{props.error}</FieldError>
        ) : (
          picked && <FieldDescription>{picked.description}</FieldDescription>
        )}
      </div>
    </FieldSet>
  )
}
