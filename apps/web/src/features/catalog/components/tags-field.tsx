import { Cancel01Icon, PlusSignIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useId, useState, type KeyboardEvent, type ReactNode } from "react"

import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"

import { useTags } from "../api/get-tags"
import { nameKeyOf } from "../utils/name-key"
import { MAX_TAG_LENGTH, MAX_TAGS } from "../utils/product-form"

const SUGGESTIONS_SHOWN = 6

/**
 * `tags` plus `name`, unless it's empty or already there (case-insensitive).
 *
 * @example addTag(["Doce"], " doce ") // ["Doce"]
 */
export function addTag(tags: readonly string[], name: string): string[] {
  const clean = name.trim().replace(/\s+/g, " ")
  if (clean === "") return [...tags]
  if (tags.some((tag) => nameKeyOf(tag) === nameKeyOf(clean))) return [...tags]
  return [...tags, clean]
}

function useSuggestions(chosen: readonly string[], typed: string): string[] {
  const tags = useTags()
  const query = nameKeyOf(typed)
  const taken = new Set(chosen.map(nameKeyOf))
  return (tags.data ?? [])
    .map((tag) => tag.name)
    .filter(
      (name) => !taken.has(nameKeyOf(name)) && nameKeyOf(name).includes(query)
    )
    .slice(0, SUGGESTIONS_SHOWN)
}

type TagsFieldProps = {
  value: readonly string[]
  onChange: (tags: string[]) => void
  error?: string
  /** A line under the field (the photo reading's hint), given its id. */
  note?: (id: string) => ReactNode
}

function TagChips(props: {
  tags: readonly string[]
  onRemove: (tag: string) => void
}) {
  if (props.tags.length === 0) return null
  return (
    <ul
      aria-label="Características escolhidas"
      className="flex flex-wrap gap-2"
    >
      {props.tags.map((tag) => (
        <li key={tag}>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-label={`Remover ${tag}`}
            onClick={() => props.onRemove(tag)}
          >
            {tag}
            <HugeiconsIcon
              icon={Cancel01Icon}
              data-icon="inline-end"
              aria-hidden
            />
          </Button>
        </li>
      ))}
    </ul>
  )
}

/**
 * Características as chips: type and press Enter (or comma) to add one,
 * new or existing; tap one of hers to add it; tap a chip to remove it.
 *
 * @example <TagsField value={tags} onChange={setTags} />
 */
export function TagsField({ value, onChange, error, note }: TagsFieldProps) {
  const id = useId()
  const [typed, setTyped] = useState("")
  const suggestions = useSuggestions(value, typed)
  const full = value.length >= MAX_TAGS
  const add = (name: string) => {
    onChange(addTag(value, name))
    setTyped("")
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" && event.key !== ",") return
    event.preventDefault()
    add(typed)
  }
  return (
    <Field data-invalid={error !== undefined}>
      <FieldLabel htmlFor={id}>Características (opcional)</FieldLabel>
      <TagChips
        tags={value}
        onRemove={(tag) => onChange(value.filter((t) => t !== tag))}
      />
      <div className="flex gap-2">
        <Input
          id={id}
          autoComplete="off"
          enterKeyHint="done"
          maxLength={MAX_TAG_LENGTH}
          disabled={full}
          aria-describedby={note ? `${id}-hint ${id}-note` : `${id}-hint`}
          aria-invalid={error !== undefined}
          placeholder="Amadeirado, Doce, Hipoalergênico…"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <Button
          type="button"
          variant="outline"
          disabled={typed.trim() === "" || full}
          onClick={() => add(typed)}
        >
          <HugeiconsIcon
            icon={PlusSignIcon}
            data-icon="inline-start"
            aria-hidden
          />
          Incluir
        </Button>
      </div>
      {error ? (
        <FieldError id={`${id}-hint`}>{error}</FieldError>
      ) : (
        <FieldDescription id={`${id}-hint`}>
          Servem para filtrar a lista. Variações (50 ml, 100 ml) ficam em Preço
          e variações.
        </FieldDescription>
      )}
      {note?.(`${id}-note`)}
      {suggestions.length > 0 && !full && (
        <ul
          aria-label="Características já usadas"
          className="flex flex-wrap gap-2"
        >
          {suggestions.map((name) => (
            <li key={name}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => add(name)}
              >
                {name}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Field>
  )
}
