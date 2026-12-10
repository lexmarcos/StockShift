import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useCoarsePointer } from "@/hooks/use-device-traits"

export type SelectOption = {
  value: string
  label: string
  disabled?: boolean
}

export type ResponsiveSelectProps = {
  options: readonly SelectOption[]
  /** `null` = nothing selected yet (placeholder shown). */
  value: string | null
  onValueChange: (value: string | null) => void
  placeholder: string
  id?: string
  name?: string
  disabled?: boolean
  "aria-label"?: string
  "aria-invalid"?: boolean
  "aria-describedby"?: string
}

/**
 * The only select screens use: the OS picker on touch devices (wheel on iOS,
 * sheet on Android), shadcn's Select with a mouse.
 *
 * @example
 * <ResponsiveSelect id="warehouse" placeholder="Selecione o depósito"
 *   options={[{ value: "w1", label: "Centro" }]} value={id} onValueChange={setId} />
 */
export function ResponsiveSelect(props: ResponsiveSelectProps) {
  const coarse = useCoarsePointer()
  return coarse ? <NativePicker {...props} /> : <PointerPicker {...props} />
}

function NativePicker(props: ResponsiveSelectProps) {
  return (
    <NativeSelect
      id={props.id}
      name={props.name}
      disabled={props.disabled}
      aria-label={props["aria-label"]}
      aria-invalid={props["aria-invalid"]}
      aria-describedby={props["aria-describedby"]}
      className="min-h-11 w-full"
      value={props.value ?? ""}
      onChange={(event) => props.onValueChange(event.target.value || null)}
    >
      <NativeSelectOption value="" disabled>
        {props.placeholder}
      </NativeSelectOption>
      {props.options.map((option) => (
        <NativeSelectOption
          key={option.value}
          value={option.value}
          disabled={option.disabled}
        >
          {option.label}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  )
}

function PointerPicker(props: ResponsiveSelectProps) {
  return (
    <Select
      items={props.options}
      name={props.name}
      disabled={props.disabled}
      value={props.value}
      onValueChange={(value) => props.onValueChange(value)}
    >
      <SelectTrigger
        id={props.id}
        aria-label={props["aria-label"]}
        aria-invalid={props["aria-invalid"]}
        aria-describedby={props["aria-describedby"]}
        className="w-full"
      >
        <SelectValue placeholder={props.placeholder} />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {props.options.map((option) => (
            <SelectItem
              key={option.value}
              value={option.value}
              disabled={option.disabled}
            >
              {option.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
