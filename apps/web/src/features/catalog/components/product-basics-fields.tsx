import { Fragment, useId, type ReactNode } from "react"
import { Controller, useFormContext, useWatch } from "react-hook-form"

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
import { useBrandOnLabelNote, usePhotoHintNote } from "./photo-reading-hints"
import { useSameNameNote } from "./same-name-note"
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

type Note = ((id: string) => ReactNode) | undefined

/** Both notes under one id, so the field is described by both. */
function bothNotes(first: Note, second: Note): Note {
  if (!first || !second) return first ?? second
  return (id) => (
    <div id={id} className="flex flex-col gap-1">
      {first(`${id}-1`)}
      {second(`${id}-2`)}
    </div>
  )
}

/**
 * Name, brand, category, características and description, each with the
 * photo reading's hint when it filled the field. The name says when another
 * product already has it; `productId` is this product's, once it exists.
 *
 * @example <ProductBasicsFields productId={null} />
 */
export function ProductBasicsFields(props: { productId: string | null }) {
  const { control } = useFormContext<ProductFormValues>()
  const brands = useBrands()
  const categories = useCategories()
  const brandOnLabel = useBrandOnLabelNote()
  const brandId = useWatch({ control, name: "brandId" })
  const nameNote = bothNotes(
    usePhotoHintNote("name"),
    useSameNameNote(props.productId)
  )
  const brandNote = usePhotoHintNote("brandId")
  const categoryNote = usePhotoHintNote("categoryId")
  const tagsNote = usePhotoHintNote("tags")
  const descriptionNote = usePhotoHintNote("description")
  return (
    <>
      <FormField control={control} name="name" label="Nome" note={nameNote}>
        {(field) => (
          <Input autoComplete="off" placeholder="Kaiak Aventura" {...field} />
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
        notes={[brandNote, brandId === null ? brandOnLabel : undefined]}
      />
      <OptionalSelect
        name="categoryId"
        label="Categoria"
        noneLabel="Sem categoria"
        options={categoryOptions(categories.data ?? [])}
        notes={[categoryNote]}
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
            note={tagsNote}
          />
        )}
      />
      <FormField
        control={control}
        name="description"
        label="Descrição (opcional)"
        note={descriptionNote}
      >
        {(field) => <Textarea rows={3} {...field} />}
      </FormField>
    </>
  )
}
