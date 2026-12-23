import { useFormContext, useWatch } from "react-hook-form"

import { FormField } from "@/components/form/form-field"
import { MoneyInput } from "@/components/form/money-input"
import { Input } from "@/components/ui/input"

import { useBrands } from "../api/get-brands"
import { useCategories } from "../api/get-categories"
import { categoryOptions } from "../utils/category-options"
import type { ProductFormValues } from "../utils/product-form"
import { OptionalSelect } from "./optional-select"
import { useBrandOnLabelNote, usePhotoHintNote } from "./photo-reading-hints"
import { bothNotes } from "./product-basics-fields"
import { useSameNameNote } from "./same-name-note"
import { SetupSuggestions } from "./setup-suggestions"

/**
 * "Tamanho ou cor": the only variant row's label. Filled, the product has
 * one labelled variation; empty, it is a simple product (no checkbox).
 */
function SizeField() {
  const { control, setValue } = useFormContext<ProductFormValues>()
  return (
    <FormField
      control={control}
      name="variants.0.label"
      label="Tamanho ou cor (opcional)"
      description="Como 50 ml, 100 ml ou Vermelho."
      note={usePhotoHintNote("label")}
    >
      {(field) => (
        <Input
          autoComplete="off"
          {...field}
          onChange={(event) => {
            field.onChange(event)
            setValue("hasVariants", event.target.value.trim() !== "")
          }}
        />
      )}
    </FormField>
  )
}

/**
 * "O produto" of "Produto novo" in the entry: name (with the same-name
 * notice), size or color, brand and category, each with the photo
 * reading's note when the page gives one.
 *
 * @example <EntryProductFields productId={product.productId} />
 */
export function EntryProductFields(props: { productId: string | null }) {
  const { control } = useFormContext<ProductFormValues>()
  const brands = useBrands()
  const categories = useCategories()
  const brandId = useWatch({ control, name: "brandId" })
  const brandOnLabel = useBrandOnLabelNote()
  const nameNote = bothNotes(
    usePhotoHintNote("name"),
    useSameNameNote(props.productId)
  )
  const brandNote = usePhotoHintNote("brandId")
  const categoryNote = usePhotoHintNote("categoryId")
  return (
    <>
      <FormField control={control} name="name" label="Nome" note={nameNote}>
        {(field) => (
          <Input autoComplete="off" placeholder="Batom Matte" {...field} />
        )}
      </FormField>
      <SizeField />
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
    </>
  )
}

/**
 * "Preço de venda" of the only variant row, with what it means.
 *
 * @example <SalePriceField />
 */
export function SalePriceField() {
  const { control } = useFormContext<ProductFormValues>()
  return (
    <FormField
      control={control}
      name="variants.0.price"
      label="Preço de venda"
      description="Quanto a cliente paga."
    >
      {(field) => <MoneyInput {...field} />}
    </FormField>
  )
}
