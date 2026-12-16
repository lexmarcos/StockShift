import type { UnitLine, VariantRef } from "@/types/api"
import { variantTitle } from "@/utils/variant-words"

export type UnitGroup = { variant: VariantRef; units: UnitLine[] }

/**
 * Units grouped by variant, by name (accents ignored, numbers by value: 50 ml
 * before 100 ml, like the API's lists), each group's units by code: a count's long "Faltando" list reads as products with counts.
 *
 * @example groupByVariant(count.missing) // [{ variant: kaiak25, units: [3 lines] }, …]
 */
export function groupByVariant(lines: readonly UnitLine[]): UnitGroup[] {
  const groups = new Map<string, UnitGroup>()
  for (const line of lines) {
    const group = groups.get(line.variant.id)
    if (group) group.units.push(line)
    else groups.set(line.variant.id, { variant: line.variant, units: [line] })
  }
  const collator = new Intl.Collator("pt-BR", {
    numeric: true,
    sensitivity: "base",
  })
  return [...groups.values()]
    .map((group) => ({
      ...group,
      units: group.units.toSorted((a, b) => a.code.localeCompare(b.code)),
    }))
    .toSorted((a, b) =>
      collator.compare(variantTitle(a.variant), variantTitle(b.variant))
    )
}
