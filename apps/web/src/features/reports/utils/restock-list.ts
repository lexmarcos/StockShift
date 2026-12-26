import type { RunningLowItem, VariantRef } from "@/types/api"
import { variantTitle } from "@/utils/variant-words"
import { WHATSAPP_URL_MAX, whatsappLink } from "@/utils/whatsapp-link"

import { leftWords } from "./report-words"

// "Acabando" as a shopping list: she orders brand by brand, in each brand's
// own app or from its seller, so the report groups by brand and each group
// leaves the app as text.

/** A product to buy again, with each store where it is running low. */
export type RestockProduct = {
  variant: VariantRef
  stores: RunningLowItem[]
}

export type RestockBrand = {
  /** Null for the products without a brand. */
  id: string | null
  name: string
  products: RestockProduct[]
}

/** Rows sharing a key, the keys in the order they first show up. */
function grouped<Key>(
  items: readonly RunningLowItem[],
  keyOf: (item: RunningLowItem) => Key
): Map<Key, RunningLowItem[]> {
  const groups = new Map<Key, RunningLowItem[]>()
  for (const item of items) {
    const rows = groups.get(keyOf(item))
    if (rows) rows.push(item)
    else groups.set(keyOf(item), [item])
  }
  return groups
}

function productsOf(items: readonly RunningLowItem[]): RestockProduct[] {
  return [...grouped(items, (item) => item.variant.id).values()].flatMap(
    (stores) => (stores[0] ? [{ variant: stores[0].variant, stores }] : [])
  )
}

/**
 * The report's rows by brand, one line per product whatever the stores.
 * The API sends the most urgent first, and that order stays, in the brands
 * (by their first product) and inside each; "Sem marca" goes last.
 *
 * @example restockByBrand(items)[0] // { id: "b-natura", name: "Natura", products: [...] }
 */
export function restockByBrand(
  items: readonly RunningLowItem[]
): RestockBrand[] {
  const byBrand = grouped(
    items,
    (item) => item.variant.product.brand?.id ?? null
  )
  const brands = [...byBrand].map(([id, rows]) => ({
    id,
    name: rows[0]?.variant.product.brand?.name ?? "Sem marca",
    products: productsOf(rows),
  }))
  return [
    ...brands.filter(({ id }) => id !== null),
    ...brands.filter(({ id }) => id === null),
  ]
}

function productLine(product: RestockProduct, showStores: boolean): string {
  const facts = product.stores.map((item) => {
    const words = `vendeu ${item.sold_units}, ${leftWords(item)}`
    return showStores ? `${item.store.name}: ${words}` : words
  })
  return `- ${variantTitle(product.variant)} (${facts.join("; ")})`
}

function heading(brand: RestockBrand): string {
  return `Comprar de novo: ${brand.name}`
}

/**
 * One brand's list as text, for "Copiar lista".
 *
 * @example restockText(natura, false) // "Comprar de novo: Natura\n- Kaiak · 25 ml (vendeu 5, tem 1)"
 */
export function restockText(brand: RestockBrand, showStores: boolean): string {
  const lines = brand.products.map((each) => productLine(each, showStores))
  return [heading(brand), ...lines].join("\n")
}

/** Only the names, the first `shown` of them, and how many were left out. */
function namesOnly(brand: RestockBrand, shown: number): string {
  const names = brand.products.map((each) => `- ${variantTitle(each.variant)}`)
  const left = names.length - shown
  const rest = left > 0 ? [`e mais ${left}`] : []
  return [heading(brand), ...names.slice(0, shown), ...rest].join("\n")
}

/**
 * The same list as a WhatsApp message (she picks the contact). A list too
 * long for a link loses the figures first, then its last names, and says
 * how many: "Copiar lista" always has it whole.
 *
 * @example opener.open(restockWhatsappLink(natura, false))
 */
export function restockWhatsappLink(
  brand: RestockBrand,
  showStores: boolean
): string {
  const whole = whatsappLink(restockText(brand, showStores), null)
  if (whole.length <= WHATSAPP_URL_MAX) return whole
  for (let shown = brand.products.length; shown > 0; shown -= 1) {
    const link = whatsappLink(namesOnly(brand, shown), null)
    if (link.length <= WHATSAPP_URL_MAX) return link
  }
  return whatsappLink(heading(brand), null)
}
