import { Radio } from "@base-ui/react/radio"
import { RadioGroup } from "@base-ui/react/radio-group"
import { Tick02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useId } from "react"

import { buttonVariants } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { cn } from "@/lib/utils"

type RadioButtonsProps<T extends string> = {
  /** Shown above the buttons, and the group's name. */
  label: string
  options: readonly { value: T; label: string }[]
  /** Null: nothing chosen yet. */
  value: T | null
  /** Nothing chosen when it had to be: said here, and the group takes the focus. */
  problem?: string | null
  disabled?: boolean
  onChange: (value: T) => void
}

/**
 * One of a few, all in sight: a radio group whose options are buttons, for
 * a choice worth one tap instead of opening a list. Two columns on a
 * phone, one line when there is room. What can't change any more still
 * shows which one it was.
 *
 * @example <RadioButtons label="Forma de pagamento" options={methods} value={null} onChange={setMethod} />
 */
export function RadioButtons<T extends string>(props: RadioButtonsProps<T>) {
  const id = useId()
  const problem = props.problem ?? null
  return (
    <RadioGroup<T | null>
      value={props.value}
      disabled={props.disabled}
      aria-labelledby={`${id}-label`}
      aria-describedby={problem ? `${id}-problem` : undefined}
      // The whole group comes into view, message and options
      // (`useFocusFirstProblem`).
      data-problem={problem ? "" : undefined}
      data-unchosen={props.value === null ? "" : undefined}
      tabIndex={-1}
      className="flex flex-col gap-2 outline-none"
      onValueChange={(value) => {
        if (value !== null) props.onChange(value)
      }}
    >
      <span id={`${id}-label`} className="text-sm leading-none font-medium">
        {props.label}
      </span>
      {problem && <FieldError id={`${id}-problem`}>{problem}</FieldError>}
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        {props.options.map((option) => (
          <Radio.Root
            key={option.value}
            value={option.value}
            nativeButton
            className={cn(
              buttonVariants({ variant: "outline", size: "lg" }),
              "aria-checked:disabled:opacity-100"
            )}
            render={
              <button type="button">
                <Radio.Indicator render={<span className="contents" />}>
                  <HugeiconsIcon
                    icon={Tick02Icon}
                    data-icon="inline-start"
                    aria-hidden
                  />
                </Radio.Indicator>
                {option.label}
              </button>
            }
          />
        ))}
      </div>
    </RadioGroup>
  )
}
