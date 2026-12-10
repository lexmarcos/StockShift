import { Cancel01Icon, Search01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useEffect, useState } from "react"

import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"

/** Long enough to skip the keystrokes of a word, short enough to feel live. */
const SEARCH_DEBOUNCE_MS = 300

/**
 * Searching customers by name or phone while typing (after a short pause);
 * "Limpar busca" empties it at once.
 *
 * @example <CustomerSearchBox initial="" onSearch={setSearch} />
 */
export function CustomerSearchBox(props: {
  initial: string
  onSearch: (search: string) => void
}) {
  const [text, setText] = useState(props.initial)
  const { onSearch } = props
  useEffect(() => {
    const timer = window.setTimeout(
      () => onSearch(text.trim()),
      SEARCH_DEBOUNCE_MS
    )
    return () => window.clearTimeout(timer)
  }, [text, onSearch])
  return (
    <InputGroup>
      <InputGroupAddon>
        <HugeiconsIcon icon={Search01Icon} aria-hidden />
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        aria-label="Buscar clientes"
        placeholder="Nome ou telefone"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {text !== "" && (
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-sm"
            aria-label="Limpar busca"
            onClick={() => {
              setText("")
              onSearch("")
            }}
          >
            <HugeiconsIcon icon={Cancel01Icon} aria-hidden />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  )
}
