import { useId } from "react"
import { Controller, useFormContext } from "react-hook-form"

import { FormField } from "@/components/form/form-field"
import {
  ResponsiveSelect,
  type SelectOption,
} from "@/components/responsive-select/responsive-select"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"

import { useBrands } from "../api/get-brands"
import { useCategories } from "../api/get-categories"
import { categoryOptions } from "../utils/category-options"
import type { ProductFormValues } from "../utils/product-form"
import { SetupSuggestions } from "./setup-suggestions"
import { TagsField } from "./tags-field"

// The OS picker can't go back to its placeholder, so "none" is an option.
const NONE = "*"

function OptionalSelect(props: {
  name: "brandId" | "categoryId"
  label: string
  noneLabel: string
  options: readonly SelectOption[]
  hint?: string
}) {
  const id = useId()
  const { control } = useFormContext<ProductFormValues>()
  return (
    <Controller
      control={control}
      name={props.name}
      render={({ field }) => (
        <Field>
          <FieldLabel htmlFor={id}>{props.label}</FieldLabel>
          <ResponsiveSelect
            id={id}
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
        </Field>
      )}
    />
  )
}

/**
 * Name, brand, category, características and description.
 *
 * @example <ProductBasicsFields />
 */
export function ProductBasicsFields() {
  const { control } = useFormContext<ProductFormValues>()
  const brands = useBrands()
  const categories = useCategories()
  return (
    <>
      <FormField control={control} name="name" label="Nome">
        {(field) => (
          <Input
            autoComplete="off"
            placeholder="Kaiak Aventura Desodorante Colônia"
            {...field}
          />
        )}
      </FormField>
      <OptionalSelect
        name="brandId"
        label="Marca"
        noneLabel="Sem marca"
        options={(brands.data ?? []).map((b) => ({
          value: b.id,
          label: b.name,
        }))}
      />
      <OptionalSelect
        name="categoryId"
        label="Categoria"
        noneLabel="Sem categoria"
        options={categoryOptions(categories.data ?? [])}
      />
      <SetupSuggestions />
      <Controller
        control={control}
        name="tags"
        render={({ field, fieldState }) => (
          <TagsField
            value={field.value}
            onChange={field.onChange}
            error={fieldState.error?.message}
          />
        )}
      />
      <FormField
        control={control}
        name="description"
        label="Descrição (opcional)"
      >
        {(field) => <Textarea rows={3} {...field} />}
      </FormField>
    </>
  )
}
