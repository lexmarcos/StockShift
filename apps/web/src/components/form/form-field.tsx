import { useId, type ReactNode } from "react"
import {
  Controller,
  type Control,
  type ControllerRenderProps,
  type FieldPath,
  type FieldValues,
} from "react-hook-form"

import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"

/**
 * What a field control receives: the react-hook-form binding plus a11y
 * wiring. Typed by the field's own path, so `value` is that field's type
 * (a string field gives a string even when the form has arrays elsewhere).
 */
export type FormControlProps<
  T extends FieldValues,
  N extends FieldPath<T> = FieldPath<T>,
> = ControllerRenderProps<T, N> & {
  id: string
  "aria-invalid": boolean
  "aria-describedby"?: string
}

type FormFieldProps<T extends FieldValues, N extends FieldPath<T>> = {
  control: Control<T>
  name: N
  label: string
  /** Shown until the field has an error, which then takes its place. */
  description?: string
  /**
   * Extra content after an error message, by error `type` (the one given to
   * `setError`), e.g. a link that fixes it.
   */
  errorActions?: Partial<Record<string, ReactNode>>
  children: (control: FormControlProps<T, N>) => ReactNode
}

/**
 * One labelled form field bound to react-hook-form: label, control, and the
 * description or error right below it (announced to screen readers).
 *
 * @example
 * <FormField control={form.control} name="email" label="E-mail">
 *   {(field) => <Input type="email" autoComplete="email" {...field} />}
 * </FormField>
 */
export function FormField<T extends FieldValues, N extends FieldPath<T>>(
  props: FormFieldProps<T, N>
) {
  const id = useId()
  return (
    <Controller
      control={props.control}
      name={props.name}
      render={({ field, fieldState }) => {
        const error = fieldState.error
        const hintId = `${id}-hint`
        const hasHint = error !== undefined || props.description !== undefined
        return (
          <Field data-invalid={error !== undefined}>
            <FieldLabel htmlFor={id}>{props.label}</FieldLabel>
            {props.children({
              ...field,
              id,
              "aria-invalid": error !== undefined,
              "aria-describedby": hasHint ? hintId : undefined,
            })}
            {error ? (
              <FieldError id={hintId}>
                {error.message} {props.errorActions?.[error.type]}
              </FieldError>
            ) : (
              props.description && (
                <FieldDescription id={hintId}>
                  {props.description}
                </FieldDescription>
              )
            )}
          </Field>
        )
      }}
    />
  )
}
