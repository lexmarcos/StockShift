import { useId } from "react"

import { Checkbox } from "@/components/ui/checkbox"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from "@/components/ui/field"

type CheckFieldProps = {
  label: string
  description?: string
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  disabled?: boolean
}

/**
 * A labelled checkbox; label and description are part of the 44px touch
 * target on phones.
 *
 * @example <CheckField label="Mostrar só arquivados" checked={on} onCheckedChange={setOn} />
 */
export function CheckField(props: CheckFieldProps) {
  const id = useId()
  return (
    <Field
      orientation="horizontal"
      data-disabled={props.disabled}
      className="min-h-8 py-1 pointer-coarse:min-h-11"
    >
      <Checkbox
        id={id}
        checked={props.checked}
        disabled={props.disabled}
        aria-describedby={props.description && `${id}-hint`}
        onCheckedChange={(checked) => props.onCheckedChange(checked)}
      />
      <FieldContent>
        <FieldLabel htmlFor={id}>{props.label}</FieldLabel>
        {props.description && (
          <FieldDescription id={`${id}-hint`}>
            {props.description}
          </FieldDescription>
        )}
      </FieldContent>
    </Field>
  )
}
