import { useId, useState } from "react"

import { CheckField } from "@/components/form/check-field"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import {
  ResponsiveSelect,
  type SelectOption,
} from "@/components/responsive-select/responsive-select"
import { Button } from "@/components/ui/button"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"

import { useBrands } from "../api/get-brands"
import { useCategories } from "../api/get-categories"
import type { ProductFilters } from "../api/get-products"
import { useTags } from "../api/get-tags"
import { categoryOptions } from "../utils/category-options"

// The OS picker's placeholder can't be picked again, so "any" is a real
// option with a sentinel value.
const ANY = "*"

function withAny(label: string, options: readonly SelectOption[]) {
  return [{ value: ANY, label }, ...options]
}

function FilterSelect(props: {
  label: string
  anyLabel: string
  options: readonly SelectOption[]
  value: string | undefined
  onChange: (value: string | undefined) => void
}) {
  const id = useId()
  return (
    <Field>
      <FieldLabel htmlFor={id}>{props.label}</FieldLabel>
      <ResponsiveSelect
        id={id}
        placeholder={props.anyLabel}
        options={withAny(props.anyLabel, props.options)}
        value={props.value ?? ANY}
        onValueChange={(value) =>
          props.onChange(value === ANY || value === null ? undefined : value)
        }
      />
    </Field>
  )
}

type FiltersOverlayProps = OverlayTaskProps & {
  filters: ProductFilters
  onApply: (filters: ProductFilters) => void
}

/**
 * Brand, category (a parent includes its subcategories), característica and
 * archived. Changes apply with "Ver produtos", so the list doesn't reload
 * under the sheet at every pick.
 *
 * @example <FiltersOverlay {...overlay} filters={filters} onApply={setFilters} />
 */
export function FiltersOverlay({
  filters,
  onApply,
  ...overlay
}: FiltersOverlayProps) {
  const [draft, setDraft] = useState<ProductFilters>(filters)
  const brands = useBrands()
  const categories = useCategories()
  const tags = useTags()
  const set = (patch: Partial<ProductFilters>) =>
    setDraft((current) => ({ ...current, ...patch }))
  const apply = (next: ProductFilters) => {
    onApply(next)
    overlay.onOpenChange(false)
  }
  return (
    <ResponsiveOverlay
      {...overlay}
      title="Filtros"
      footer={
        <>
          <Button size="lg" onClick={() => apply(draft)}>
            Ver produtos
          </Button>
          <Button
            size="lg"
            variant="outline"
            onClick={() => apply({ search: filters.search })}
          >
            Limpar filtros
          </Button>
        </>
      }
    >
      <FieldGroup className="pb-4">
        <FilterSelect
          label="Marca"
          anyLabel="Todas as marcas"
          options={(brands.data ?? []).map((b) => ({
            value: b.id,
            label: b.name,
          }))}
          value={draft.brand_id}
          onChange={(brand_id) => set({ brand_id })}
        />
        <FilterSelect
          label="Categoria"
          anyLabel="Todas as categorias"
          options={categoryOptions(categories.data ?? [])}
          value={draft.category_id}
          onChange={(category_id) => set({ category_id })}
        />
        <FilterSelect
          label="Característica"
          anyLabel="Todas as características"
          options={(tags.data ?? []).map((t) => ({
            value: t.name,
            label: t.name,
          }))}
          value={draft.tag}
          onChange={(tag) => set({ tag })}
        />
        <CheckField
          label="Mostrar só arquivados"
          description="Produtos arquivados não aparecem na lista normal."
          checked={draft.archived === true}
          onCheckedChange={(archived) =>
            set({ archived: archived || undefined })
          }
        />
      </FieldGroup>
    </ResponsiveOverlay>
  )
}
