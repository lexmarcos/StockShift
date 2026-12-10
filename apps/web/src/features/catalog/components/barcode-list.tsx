import { Delete02Icon, PlusSignIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import type { ReactNode } from "react"
import { useFieldArray, useFormContext } from "react-hook-form"

import { FormField } from "@/components/form/form-field"
import { Button } from "@/components/ui/button"
import { FieldLegend, FieldSet } from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"

import type { ProductFormValues } from "../utils/product-form"
import { usePhotoHintNote } from "./photo-reading-hints"

/**
 * SCANNER SLOT. The camera scanner (built separately) plugs in here: the
 * route passes `renderScanButton`, which gets the code's label and a
 * callback that fills this barcode field. Without it, no button shows.
 *
 * @example renderScanButton={({ label, onScan }) => <ScanButton label={label} onScan={onScan} />}
 */
export type RenderScanButton = (props: {
  /** Accessible name, e.g. "Escanear código de barras 1". */
  label: string
  onScan: (code: string) => void
}) => ReactNode

type BarcodeListProps = {
  variantIndex: number
  renderScanButton?: RenderScanButton
}

/**
 * A variation's barcodes (0..n): one field per code, typed with the
 * numeric keypad and checked against the GTIN check digit when she leaves
 * the field.
 *
 * @example <BarcodeList variantIndex={0} renderScanButton={scan} />
 */
export function BarcodeList({
  variantIndex,
  renderScanButton,
}: BarcodeListProps) {
  const form = useFormContext<ProductFormValues>()
  const name = `variants.${variantIndex}.barcodes` as const
  const barcodes = useFieldArray({ control: form.control, name })
  // A photo reading only ever fills the first code of the only row.
  const readNote = usePhotoHintNote("barcode")
  const noteFor = (index: number) =>
    variantIndex === 0 && index === 0 ? readNote : undefined
  return (
    <FieldSet className="gap-3">
      <FieldLegend variant="label">Código de barras</FieldLegend>
      {barcodes.fields.map((row, index) => {
        const label =
          barcodes.fields.length > 1 ? `Código ${index + 1}` : "Código"
        return (
          <FormField
            key={row.id}
            control={form.control}
            name={`${name}.${index}.value`}
            label={label}
            note={noteFor(index)}
          >
            {(field) => (
              <InputGroup>
                <InputGroupInput
                  inputMode="numeric"
                  autoComplete="off"
                  enterKeyHint="next"
                  className="font-mono tabular-nums"
                  {...field}
                />
                <InputGroupAddon align="inline-end">
                  {renderScanButton?.({
                    label: `Escanear ${label.toLowerCase()} de barras`,
                    onScan: (code) =>
                      form.setValue(`${name}.${index}.value`, code, {
                        shouldValidate: true,
                        shouldDirty: true,
                      }),
                  })}
                  <InputGroupButton
                    size="icon-sm"
                    aria-label={`Remover ${label.toLowerCase()} de barras`}
                    onClick={() => barcodes.remove(index)}
                  >
                    <HugeiconsIcon icon={Delete02Icon} aria-hidden />
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
            )}
          </FormField>
        )
      })}
      <Button
        type="button"
        variant="ghost"
        className="self-start"
        onClick={() => barcodes.append({ value: "" })}
      >
        <HugeiconsIcon
          icon={PlusSignIcon}
          data-icon="inline-start"
          aria-hidden
        />
        {barcodes.fields.length === 0
          ? "Adicionar código de barras"
          : "Adicionar outro código"}
      </Button>
    </FieldSet>
  )
}
