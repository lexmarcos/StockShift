import { describe, expect, it } from "vitest"

import type { RunningLowItem } from "@/types/api"
import { WHATSAPP_URL_MAX } from "@/utils/whatsapp-link"

import {
  restockByBrand,
  restockText,
  restockWhatsappLink,
  type RestockBrand,
} from "./restock-list"

const NATURA = { id: "b-natura", name: "Natura" }
const AVON = { id: "b-avon", name: "Avon" }

function low(
  name: string,
  brand: typeof NATURA | null,
  options: {
    store?: string
    sold?: number
    left?: number
    coming?: number
  } = {}
): RunningLowItem {
  const { store = "Natal", sold = 5, left = 1, coming = 0 } = options
  return {
    variant: {
      id: `v-${name}`,
      label: null,
      product: { id: `p-${name}`, name, brand },
    },
    store: { id: `store-${store}`, name: store },
    sold_units: sold,
    available_units: left,
    incoming_units: coming,
  }
}

function only(brands: readonly RestockBrand[]): RestockBrand {
  const [brand] = brands
  if (!brand || brands.length > 1)
    throw new Error(`expected one brand, got ${brands.length}`)
  return brand
}

function messageOf(link: string): string {
  return new URL(link).searchParams.get("text") ?? ""
}

describe("restockByBrand", () => {
  it("keeps the API's order in and between brands, without a brand last", () => {
    const brands = restockByBrand([
      low("Sabonete", null),
      low("Kaiak", NATURA),
      low("Batom", AVON),
      low("Luna", NATURA),
    ])
    expect(
      brands.map(({ name, products }) => [
        name,
        products.map(({ variant }) => variant.product.name),
      ])
    ).toEqual([
      ["Natura", ["Kaiak", "Luna"]],
      ["Avon", ["Batom"]],
      ["Sem marca", ["Sabonete"]],
    ])
  })

  it("lists a product once, with each store where it is low", () => {
    const natura = only(
      restockByBrand([
        low("Kaiak", NATURA, { store: "Janduís" }),
        low("Luna", NATURA),
        low("Kaiak", NATURA, { store: "Natal" }),
      ])
    )
    expect(natura.products).toHaveLength(2)
    expect(natura.products[0]?.stores.map(({ store }) => store.name)).toEqual([
      "Janduís",
      "Natal",
    ])
  })
})

describe("restockText", () => {
  const natura = only(
    restockByBrand([
      low("Kaiak", NATURA, { sold: 5, left: 1, coming: 2 }),
      low("Kaiak", NATURA, { store: "Janduís", sold: 2, left: 0 }),
    ])
  )

  it("names each store when it adds up several", () => {
    expect(restockText(natura, true)).toBe(
      "Comprar de novo: Natura\n- Kaiak (Natal: vendeu 5, tem 1 e 2 a caminho; Janduís: vendeu 2, não tem mais)"
    )
  })

  it("leaves the store out with only one", () => {
    const one = only(restockByBrand([low("Kaiak", NATURA)]))
    expect(restockText(one, false)).toBe(
      "Comprar de novo: Natura\n- Kaiak (vendeu 5, tem 1)"
    )
  })
})

/** Natura with `count` products running low. */
function longList(count: number): RestockBrand {
  const items = Array.from({ length: count }, (_, at) =>
    low(`Loção hidratante ${at}`, NATURA)
  )
  return only(restockByBrand(items))
}

describe("restockWhatsappLink", () => {
  it("sends the list whole when it fits", () => {
    const brand = longList(3)
    expect(messageOf(restockWhatsappLink(brand, false))).toBe(
      restockText(brand, false)
    )
  })

  it("drops the figures before any product", () => {
    const link = restockWhatsappLink(longList(35), false)
    expect(link.length).toBeLessThanOrEqual(WHATSAPP_URL_MAX)
    const lines = messageOf(link).split("\n")
    expect(lines).toHaveLength(36)
    expect(lines[1]).toBe("- Loção hidratante 0")
  })

  it("says how many products didn't fit", () => {
    const link = restockWhatsappLink(longList(200), false)
    expect(link.length).toBeLessThanOrEqual(WHATSAPP_URL_MAX)
    const lines = messageOf(link).split("\n")
    const shown = lines.filter((line) => line.startsWith("- ")).length
    expect(shown).toBeGreaterThan(20)
    expect(lines.at(-1)).toBe(`e mais ${200 - shown}`)
  })
})
