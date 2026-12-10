import type { SelectOption } from "@/components/responsive-select/responsive-select"
import type { CategoryNode } from "@/types/api"

/** The separator between a category and its subcategory on screen. */
export const CATEGORY_SEPARATOR = " › "

/**
 * The tree as one flat pick list, each subcategory right after its parent:
 * "Perfumes", "Perfumes › Feminino", "Perfumes › Masculino", "Sabonetes".
 *
 * @example categoryOptions(tree)
 */
export function categoryOptions(tree: readonly CategoryNode[]): SelectOption[] {
  return tree.flatMap((category) => [
    { value: category.id, label: category.name },
    ...category.children.map((child) => ({
      value: child.id,
      label: `${category.name}${CATEGORY_SEPARATOR}${child.name}`,
    })),
  ])
}

/**
 * "Perfumes › Feminino" for a product's category (with its parent), or
 * just "Sabonetes".
 *
 * @example categoryPath({ name: "Feminino", parent: { name: "Perfumes" } }) // "Perfumes › Feminino"
 */
export function categoryPath(category: {
  name: string
  parent?: { name: string } | null
}): string {
  if (!category.parent) return category.name
  return `${category.parent.name}${CATEGORY_SEPARATOR}${category.name}`
}

/** Lowercase without accents: "Perfumes masculinos" ~ "PERFUMES". */
function folded(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR")
}

/**
 * A category as the list row says it, the way she'd say it at the counter:
 * the parent and the subcategory together ("Perfume" + "Masculino" →
 * "Perfume Masculino"); the subcategory alone when it already starts with
 * the parent's name, ignoring case and accents ("Perfumes" + "Perfumes
 * masculinos" → "Perfumes masculinos"); a top-level category alone.
 *
 * @example categoryPhrase({ name: "Masculino", parent: { name: "Perfume" } }) // "Perfume Masculino"
 */
export function categoryPhrase(category: {
  name: string
  parent?: { name: string } | null
}): string {
  const parent = category.parent?.name
  if (!parent || folded(category.name).startsWith(folded(parent)))
    return category.name
  return `${parent} ${category.name}`
}
