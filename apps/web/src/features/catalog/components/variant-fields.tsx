import { Delete02Icon, PlusSignIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useFieldArray, useFormContext, useWatch } from "react-hook-form"

import { FormField } from "@/components/form/form-field"
import { MoneyInput } from "@/components/form/money-input"
import { Button } from "@/components/ui/button"
import { FieldGroup } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"

import {
  emptyVariant,
  MAX_NEW_VARIANTS,
  type ProductFormValues,
} from "../utils/product-form"
import { BarcodeList, type RenderScanButton } from "./barcode-list"
import { CheckField } from "./check-field"
import { usePhotoHintNote } from "./photo-reading-hints"

type VariantProps = { index: number; renderScanButton?: RenderScanButton }

/** Price, weight and barcodes: what every variant (or a simple product) has. */
function PricingFields({ index, renderScanButton }: VariantProps) {
  const { control } = useFormContext<ProductFormValues>()
  return (
    <>
      <FormField
        control={control}
        name={`variants.${index}.price`}
        label="Preço de venda"
      >
        {(field) => <MoneyInput {...field} />}
      </FormField>
      <FormField
        control={control}
        name={`variants.${index}.weight`}
        label="Peso (opcional)"
        description="Em gramas, com a embalagem."
      >
        {(field) => (
          <InputGroup>
            <InputGroupInput
              inputMode="numeric"
              autoComplete="off"
              className="tabular-nums"
              {...field}
            />
            <InputGroupAddon align="inline-end">g</InputGroupAddon>
          </InputGroup>
        )}
      </FormField>
      <BarcodeList variantIndex={index} renderScanButton={renderScanButton} />
    </>
  )
}

function VariantCard(
  props: VariantProps & { count: number; onRemove: () => void }
) {
  const { control } = useFormContext<ProductFormValues>()
  const label = useWatch({ control, name: `variants.${props.index}.label` })
  // A photo reading only ever fills the first (and only) row.
  const labelNote = usePhotoHintNote("label")
  const title = label.trim() || `Variação ${props.index + 1}`
  return (
    <li>
      <section
        aria-label={title}
        className="flex flex-col gap-6 rounded-2xl border px-4 pt-3 pb-5"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="truncate text-base font-medium">{title}</h3>
          {props.count > 1 && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Remover ${title}`}
              onClick={props.onRemove}
            >
              <HugeiconsIcon icon={Delete02Icon} aria-hidden />
            </Button>
          )}
        </div>
        <FormField
          control={control}
          name={`variants.${props.index}.label`}
          label="Nome da variação"
          description="Como 50 ml, 100 ml, P, Vermelho."
          note={props.index === 0 ? labelNote : undefined}
        >
          {(field) => <Input autoComplete="off" {...field} />}
        </FormField>
        <PricingFields
          index={props.index}
          renderScanButton={props.renderScanButton}
        />
      </section>
    </li>
  )
}

/**
 * Price, weight and barcodes. A simple product shows them directly, with
 * no "variação" anywhere; "Este produto tem variações" turns them into a
 * list where each variation has a name and its own price, weight and
 * barcodes. Going back to simple needs a single variation left.
 *
 * @example <VariantFields renderScanButton={scan} />
 */
export function VariantFields({
  renderScanButton,
}: {
  renderScanButton?: RenderScanButton
}) {
  const form = useFormContext<ProductFormValues>()
  const variants = useFieldArray({
    control: form.control,
    name: "variants",
    keyName: "rowId",
  })
  const hasVariants = useWatch({ control: form.control, name: "hasVariants" })
  const toggle = (on: boolean) => {
    form.setValue("hasVariants", on, { shouldDirty: true })
    if (on && variants.fields.length === 1)
      variants.append(emptyVariant(), { shouldFocus: false })
    if (!on) form.clearErrors("variants")
  }
  return (
    <FieldGroup>
      <CheckField
        label="Este produto tem variações (tamanho, volume, cor…)"
        description={`Amadeirado ou Doce é característica; 50 ml ou 100 ml é variação. Cada variação tem seu preço, peso e código de barras.${
          hasVariants && variants.fields.length > 1
            ? " Para voltar a um produto simples, deixe só uma variação."
            : ""
        }`}
        checked={hasVariants}
        disabled={hasVariants && variants.fields.length > 1}
        onCheckedChange={toggle}
      />
      {hasVariants ? (
        <>
          <ul aria-label="Variações" className="flex flex-col gap-4">
            {variants.fields.map((row, index) => (
              <VariantCard
                key={row.rowId}
                index={index}
                count={variants.fields.length}
                onRemove={() => variants.remove(index)}
                renderScanButton={renderScanButton}
              />
            ))}
          </ul>
          {variants.fields.length < MAX_NEW_VARIANTS ? (
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="self-start"
              onClick={() => variants.append(emptyVariant())}
            >
              <HugeiconsIcon
                icon={PlusSignIcon}
                data-icon="inline-start"
                aria-hidden
              />
              Adicionar variação
            </Button>
          ) : (
            <p className="text-base text-muted-foreground">
              Até {MAX_NEW_VARIANTS} variações por produto.
            </p>
          )}
        </>
      ) : (
        <PricingFields index={0} renderScanButton={renderScanButton} />
      )}
    </FieldGroup>
  )
}
