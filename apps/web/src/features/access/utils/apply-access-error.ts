import type { FieldValues, Path, UseFormReturn } from "react-hook-form"

import { describeAccessError, type AccessField } from "./describe-access-error"

/**
 * Puts a failed user/role call where it belongs on `form`: at the field it
 * names (focused) when the form has it, otherwise above the button.
 *
 * @example mutation.mutate(values, { onError: (error) => applyAccessError(form, error, ["email", "display_name"]) })
 */
export function applyAccessError<T extends FieldValues>(
  form: UseFormReturn<T>,
  error: unknown,
  fields: ReadonlyArray<AccessField & Path<T>>
): void {
  const placement = describeAccessError(error)
  const field =
    placement.at === "field"
      ? fields.find((candidate) => candidate === placement.field)
      : undefined
  if (field) {
    form.setError(field, { message: placement.message }, { shouldFocus: true })
    return
  }
  form.setError("root", { message: placement.message })
}
