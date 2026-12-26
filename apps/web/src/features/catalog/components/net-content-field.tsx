import { useController, useFormContext } from "react-hook-form"

import { FormField } from "@/components/form/form-field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import type { NetContentUnit } from "@/types/api"

import { NET_CONTENT_UNITS, typedUnit } from "../utils/net-content"
import type { ProductFormValues } from "../utils/product-form"
import { usePhotoHintNote } from "./photo-reading-hints"

/**
 * g | ml, attached to the amount: two buttons, the chosen one pressed, each
 * 44px on touch screens with 8px between them.
 */
function UnitChoice(props: {
  value: NetContentUnit
  onChange: (unit: NetContentUnit) => void
}) {
  return (
    <fieldset aria-label="Unidade" className="flex gap-2">
      {NET_CONTENT_UNITS.map((unit) => (
        <InputGroupButton
          key={unit}
          variant={unit === props.value ? "secondary" : "ghost"}
          aria-pressed={unit === props.value}
          className="pointer-coarse:min-w-11"
          onClick={() => props.onChange(unit)}
        >
          {unit}
        </InputGroupButton>
      ))}
    </fieldset>
  )
}

/**
 * "Peso ou volume (opcional)": the net content as the package prints it,
 * "100 ml" or "3,5 g". The decimal keypad on phones; the unit is the g | ml
 * choice beside it (g until she picks), and typing it after the number
 * ("100 ml", "3,5g") picks it too. A photo reading fills the first one, and
 * its hint shows here.
 *
 * @example <NetContentField index={0} />
 */
export function NetContentField({ index }: { index: number }) {
  const { control } = useFormContext<ProductFormValues>()
  const readNote = usePhotoHintNote("netContent")
  const unit = useController({
    control,
    name: `variants.${index}.netContentUnit`,
  })
  return (
    <FormField
      control={control}
      name={`variants.${index}.netContent`}
      label="Peso ou volume (opcional)"
      description="Como vem escrito na embalagem, ex.: 100 ml ou 3,5 g."
      note={index === 0 ? readNote : undefined}
    >
      {({ onChange, ...field }) => (
        <InputGroup>
          <InputGroupInput
            {...field}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            className="tabular-nums"
            onChange={(event) => {
              const typed = typedUnit(event.target.value)
              if (typed) unit.field.onChange(typed.unit)
              onChange(typed ? typed.text : event.target.value)
            }}
          />
          <InputGroupAddon align="inline-end">
            <UnitChoice
              value={unit.field.value}
              onChange={unit.field.onChange}
            />
          </InputGroupAddon>
        </InputGroup>
      )}
    </FormField>
  )
}
