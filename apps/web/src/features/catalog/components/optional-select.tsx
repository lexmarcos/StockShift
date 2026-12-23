import { Fragment, useId, type ReactNode } from "react"
import { Controller, useFormContext } from "react-hook-form"

import {
  ResponsiveSelect,
  type SelectOption,
} from "@/components/responsive-select/responsive-select"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"

import type { ProductFormValues } from "../utils/product-form"

// The OS picker can't go back to its placeholder, so "none" is an option.
const NONE = "*"

/**
 * Brand or category: a picker whose first option is "none" (the form keeps
 * `null`), with notes under it (the photo reading's hints).
 *
 * @example <OptionalSelect name="brandId" label="Marca" noneLabel="Sem marca" options={brands} />
 */
export function OptionalSelect(props: {
  name: "brandId" | "categoryId"
  label: string
  noneLabel: string
  options: readonly SelectOption[]
  hint?: string
  notes?: ReadonlyArray<((id: string) => ReactNode) | undefined>
}) {
  const id = useId()
  const { control } = useFormContext<ProductFormValues>()
  const notes = (props.notes ?? []).flatMap((note, index) =>
    note ? [{ id: `${id}-note-${index}`, render: note }] : []
  )
  const describedBy = notes.map((note) => note.id).join(" ") || undefined
  return (
    <Controller
      control={control}
      name={props.name}
      render={({ field }) => (
        <Field>
          <FieldLabel htmlFor={id}>{props.label}</FieldLabel>
          <ResponsiveSelect
            id={id}
            aria-describedby={describedBy}
            placeholder={props.noneLabel}
            options={[
              { value: NONE, label: props.noneLabel },
              ...props.options,
            ]}
            value={field.value ?? NONE}
            onValueChange={(value) =>
              field.onChange(value === NONE ? null : value)
            }
          />
          {props.hint && <FieldDescription>{props.hint}</FieldDescription>}
          {notes.map((note) => (
            <Fragment key={note.id}>{note.render(note.id)}</Fragment>
          ))}
        </Field>
      )}
    />
  )
}
