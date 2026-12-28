import { useId } from "react"

import { ResponsiveSelect } from "@/components/responsive-select/responsive-select"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"

import {
  WRITE_OFF_REASONS,
  type WriteOffChoice,
} from "../utils/write-off-reasons"

/**
 * Why units leave: the reason (a picker) and a note, required for "Outro".
 * Errors show once she tried to confirm.
 *
 * @example <WriteOffFields value={choice} onChange={setChoice} errors={{}} />
 */
export function WriteOffFields(props: {
  value: WriteOffChoice
  onChange: (value: WriteOffChoice) => void
  errors: { reason?: string; note?: string }
  disabled?: boolean
}) {
  const reasonId = useId()
  const noteId = useId()
  const other = props.value.reason === "other"
  return (
    <div className="flex flex-col gap-4">
      <Field data-invalid={props.errors.reason !== undefined}>
        <FieldLabel htmlFor={reasonId}>Motivo</FieldLabel>
        <ResponsiveSelect
          id={reasonId}
          placeholder="Escolha o motivo"
          options={WRITE_OFF_REASONS}
          value={props.value.reason}
          disabled={props.disabled}
          aria-invalid={props.errors.reason !== undefined}
          onValueChange={(reason) =>
            props.onChange({
              ...props.value,
              reason:
                WRITE_OFF_REASONS.find((r) => r.value === reason)?.value ??
                null,
            })
          }
        />
        {props.errors.reason && <FieldError>{props.errors.reason}</FieldError>}
      </Field>
      <Field data-invalid={props.errors.note !== undefined}>
        <FieldLabel htmlFor={noteId}>
          {other ? "Observação" : "Observação (opcional)"}
        </FieldLabel>
        <Textarea
          id={noteId}
          rows={2}
          disabled={props.disabled}
          aria-invalid={props.errors.note !== undefined}
          value={props.value.note}
          onChange={(event) =>
            props.onChange({ ...props.value, note: event.target.value })
          }
        />
        {props.errors.note ? (
          <FieldError>{props.errors.note}</FieldError>
        ) : (
          other && <FieldDescription>Conte o que aconteceu.</FieldDescription>
        )}
      </Field>
    </div>
  )
}
