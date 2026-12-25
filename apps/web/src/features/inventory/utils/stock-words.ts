import type { EntryKind, ProductStock } from "@/types/api"

const count = new Intl.NumberFormat("pt-BR")

/** "1 lote" / "3 lotes" (and the like for any noun with a plain -s plural). */
function counted(n: number, singular: string, plural: string): string {
  return `${count.format(n)} ${n === 1 ? singular : plural}`
}

/**
 * A product's stock as the list row shows it, short enough for a phone at
 * the counter: "12 un. · 3 lotes", "1 un. · 1 lote", or "Sem estoque" in
 * words when nothing is left (never a bare 0 or a color alone). `spoken` is
 * the same for screen readers, without the abbreviation.
 *
 * @example stockWords({ in_stock: 12, lots: 3 }) // { shown: "12 un. · 3 lotes", spoken: "12 unidades em 3 lotes" }
 */
export function stockWords(stock: Pick<ProductStock, "in_stock" | "lots">): {
  shown: string
  spoken: string
} {
  if (stock.in_stock === 0)
    return { shown: "Sem estoque", spoken: "Sem estoque" }
  const lots = counted(stock.lots, "lote", "lotes")
  return {
    shown: `${count.format(stock.in_stock)} un. · ${lots}`,
    spoken: `${counted(stock.in_stock, "unidade", "unidades")} em ${lots}`,
  }
}

/**
 * What an entry was, on its page and in the list.
 *
 * @example entryKindText("opening") // "Estoque que já existia"
 */
export function entryKindText(kind: EntryKind): string {
  return kind === "opening" ? "Estoque que já existia" : "Compra"
}
