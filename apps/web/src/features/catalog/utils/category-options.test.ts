import { describe, expect, it } from "vitest"

import type { CategoryNode } from "@/types/api"

import { categoryOptions, categoryPath } from "./category-options"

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
