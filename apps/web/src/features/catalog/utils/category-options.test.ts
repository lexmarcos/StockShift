import { describe, expect, it } from "vitest"

import type { CategoryNode } from "@/types/api"

import {
  categoryOptions,
  categoryPath,
  categoryPhrase,
} from "./category-options"

const node = (
  id: string,
  name: string,
  children: CategoryNode[] = [],
  parent_id: string | null = null
): CategoryNode => ({ id, name, parent_id, product_count: 0, children })

describe("categoryOptions", () => {
  it("lists each subcategory right after its parent, with the path", () => {
    const tree = [
      node("c-1", "Perfumes", [
        node("c-2", "Feminino", [], "c-1"),
        node("c-3", "Masculino", [], "c-1"),
      ]),
      node("c-4", "Sabonetes"),
    ]
    expect(categoryOptions(tree)).toEqual([
      { value: "c-1", label: "Perfumes" },
      { value: "c-2", label: "Perfumes › Feminino" },
      { value: "c-3", label: "Perfumes › Masculino" },
      { value: "c-4", label: "Sabonetes" },
    ])
  })
})

describe("categoryPath", () => {
  it("shows the parent of a subcategory", () => {
    expect(
      categoryPath({ name: "Feminino", parent: { name: "Perfumes" } })
    ).toBe("Perfumes › Feminino")
    expect(categoryPath({ name: "Sabonetes", parent: null })).toBe("Sabonetes")
  })
})

describe("categoryPhrase", () => {
  it("joins a subcategory to its parent with a space", () => {
    expect(
      categoryPhrase({ name: "Masculino", parent: { name: "Perfume" } })
    ).toBe("Perfume Masculino")
  })

  it("keeps only the subcategory when it already starts with the parent", () => {
    expect(
      categoryPhrase({
        name: "Perfumes masculinos",
        parent: { name: "Perfumes" },
      })
    ).toBe("Perfumes masculinos")
    expect(
      categoryPhrase({ name: "ÓLEOS corporais", parent: { name: "Óleos" } })
    ).toBe("ÓLEOS corporais")
    expect(
      categoryPhrase({ name: "Oleos corporais", parent: { name: "Óleos" } })
    ).toBe("Oleos corporais")
  })

  it("shows a top-level category alone", () => {
    expect(categoryPhrase({ name: "Sabonetes", parent: null })).toBe(
      "Sabonetes"
    )
    expect(categoryPhrase({ name: "Sabonetes" })).toBe("Sabonetes")
  })
})
