import type { VariantRef } from "@/types/api"

/**
 * How a variant is named on inventory screens: the product, then its
 * variation when it has one.
 *
 * @example variantTitle({ label: "100 ml", product: { name: "Kaiak" } }) // "Kaiak · 100 ml"
 */
export function variantTitle(variant: VariantRef): string {
  return variant.label
    ? `${variant.product.name} · ${variant.label}`
    : variant.product.name
}

/**
 * "3 unidades", "1 unidade".
 *
 * @example unitCount(1) // "1 unidade"
 */
export function unitCount(count: number): string {
  const number = new Intl.NumberFormat("pt-BR").format(count)
  return `${number} ${count === 1 ? "unidade" : "unidades"}`
}
