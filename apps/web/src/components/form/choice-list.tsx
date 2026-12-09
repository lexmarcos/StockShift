import { useId } from "react"

import { Checkbox } from "@/components/ui/checkbox"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"

export type Choice = { value: string; label: string; description?: string }

type ChoiceListProps = {
  legend: string
  /** Under the legend: why the list is locked, or what picking means. */
  hint?: string
  choices: readonly Choice[]
  value: readonly string[]
  onChange: (value: string[]) => void
  disabled?: boolean
}

/**
 * Several-of-many as checkboxes (roles of a user, permissions of a role,
 * members of a store).
 * Each row is a 44px target: tapping the label toggles too.
 *
 * @example <ChoiceList legend="Papéis" choices={roles} value={ids} onChange={setIds} />
 */
export function ChoiceList(props: ChoiceListProps) {
  const id = useId()
  const toggle = (choice: string, checked: boolean) => {
    const rest = props.value.filter((value) => value !== choice)
    props.onChange(checked ? [...rest, choice] : rest)
  }
  return (
    <FieldSet
      disabled={props.disabled}
      aria-describedby={props.hint && `${id}-hint`}
    >
      <FieldLegend variant="label">{props.legend}</FieldLegend>
      {props.hint && (
        <FieldDescription id={`${id}-hint`}>{props.hint}</FieldDescription>
      )}
      <div className="flex flex-col gap-1">
        {props.choices.map((choice) => {
          const controlId = `${id}-${choice.value}`
          return (
            <Field
              key={choice.value}
              orientation="horizontal"
              data-disabled={props.disabled}
              className="min-h-8 py-1 pointer-coarse:min-h-11"
            >
              <Checkbox
                id={controlId}
                checked={props.value.includes(choice.value)}
                disabled={props.disabled}
                onCheckedChange={(checked) => toggle(choice.value, checked)}
              />
              <FieldContent>
                <FieldLabel htmlFor={controlId}>{choice.label}</FieldLabel>
                {choice.description && (
                  <FieldDescription>{choice.description}</FieldDescription>
                )}
              </FieldContent>
            </Field>
          )
        })}
      </div>
    </FieldSet>
  )
}
