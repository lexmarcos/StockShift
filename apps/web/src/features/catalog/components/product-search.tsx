import { Cancel01Icon, Search01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useEffect, useRef, useState } from "react"

import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"

/** Long enough to skip the keystrokes of a word, short enough to feel live. */
export const SEARCH_DEBOUNCE_MS = 300

type ProductSearchProps = {
  value: string
  onSearch: (search: string) => void
}

/**
 * The list's search box: name, variation or barcode. Searches while
 * typing (after a short pause); "Limpar busca" empties it at once.
 *
 * @example <ProductSearch value={filters.search ?? ""} onSearch={search} />
 */
export function ProductSearch({ value, onSearch }: ProductSearchProps) {
  const [text, setText] = useState(value)
  // What the URL already has, so a re-render doesn't search again.
  const pushed = useRef(value)
  useEffect(() => {
    if (text.trim() === pushed.current.trim()) return undefined
    const timer = window.setTimeout(() => {
      pushed.current = text
      onSearch(text.trim())
    }, SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [text, onSearch])
  const clear = () => {
    setText("")
    pushed.current = ""
    onSearch("")
  }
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
        aria-label="Buscar produtos"
        placeholder="Nome, variação ou código de barras"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {text !== "" && (
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-sm"
            aria-label="Limpar busca"
            onClick={clear}
          >
            <HugeiconsIcon icon={Cancel01Icon} aria-hidden />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  )
}
