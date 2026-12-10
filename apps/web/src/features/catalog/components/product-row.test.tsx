import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { describe, expect, it } from "vitest"

import type { ProductSummary } from "@/types/api"

import { ProductRow } from "./product-row"

const humor: ProductSummary = {
  id: "8d0c5a8e-2f7e-4b8f-9a51-0a4f3c2b1d10",
  name: "Humor Paz e Humor",
  archived: false,
  brand: { id: "b1", name: "O Boticário" },
  category: {
    id: "c2",
    name: "Masculino",
    parent: { id: "c1", name: "Perfume" },
  },
  cover_photo: null,
  price_min_cents: 12990,
  price_max_cents: 12990,
  variant_count: 1,
}

function metaText(product: ProductSummary): string {
  render(
    <MemoryRouter>
      <ul>
        <ProductRow product={product} />
      </ul>
    </MemoryRouter>
  )
  const meta = screen.getByText((_, node) =>
    Boolean(node?.textContent?.endsWith("Masculino") && !node.children.length)
  )
  return meta.textContent ?? ""
}

describe("ProductRow brand · category line", () => {
  it("breaks only between the brand and the category, never inside them", () => {
    expect(metaText(humor)).toBe("O Boticário · Perfume Masculino")
  })

  it("shows the category alone, unbroken, when there is no brand", () => {
    expect(metaText({ ...humor, brand: null })).toBe("Perfume Masculino")
  })
})
