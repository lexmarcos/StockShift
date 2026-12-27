import { useId, useState, type FormEvent } from "react"

import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import type { ScanFormat, ScanResult } from "@/lib/barcode-decoder"

import { manualHint, readManualCode } from "./manual-code"

type ManualEntryProps = {
  /** The form's id, for the submit button in the overlay footer. */
  formId: string
  accepted: readonly ScanFormat[]
  onEntered: (result: ScanResult) => void
}

/**
 * "Digitar código": the way in when the camera can't help (blocked, no
 * camera, a worn label). Validated like a scan.
 *
 * @example <ManualEntry formId="manual-code" accepted={formats} onEntered={onDetected} />
 */
export function ManualEntry({ formId, accepted, onEntered }: ManualEntryProps) {
  const inputId = useId()
  const [typed, setTyped] = useState("")
  const [error, setError] = useState<string | null>(null)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const read = readManualCode(typed, accepted)
    if ("error" in read) {
      setError(read.error)
      return
    }
    setError(null)
    setTyped("")
    onEntered(read)
  }

  return (
    <form id={formId} onSubmit={submit} noValidate>
      <Field data-invalid={error !== null || undefined}>
        <FieldLabel htmlFor={inputId}>Código</FieldLabel>
        <Input
          id={inputId}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="characters"
          spellCheck={false}
          enterKeyHint="done"
          aria-describedby={`${inputId}-hint ${inputId}-error`}
          aria-invalid={error !== null || undefined}
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- the person chose "Digitar código"; the keyboard is what they asked for
          autoFocus
        />
        <FieldDescription id={`${inputId}-hint`}>
          {manualHint(accepted)}
        </FieldDescription>
        {error && <FieldError id={`${inputId}-error`}>{error}</FieldError>}
      </Field>
    </form>
  )
}
