import { Home09Icon } from "@hugeicons/core-free-icons"
import { describe, expect, it } from "vitest"

import {
  isInSection,
  NAV_SECTIONS,
  visibleSections,
  type NavSection,
} from "./navigation"
import { paths } from "./paths"

const STOCK: NavSection = {
  label: "Estoque",
  icon: Home09Icon,
  path: "/estoque",
}
const USERS_ONLY: NavSection = {
  label: "Equipe",
  icon: Home09Icon,
  path: "/equipe",
  permission: "users.manage",
}

describe("visibleSections", () => {
  it("keeps sections without a permission and those the user holds, in order", () => {
    expect(
      visibleSections([STOCK, USERS_ONLY], ["users.manage"]).map(
        (section) => section.label
      )
    ).toEqual(["Estoque", "Equipe"])
  })

  it("leaves out a section whose permission the user lacks", () => {
    expect(visibleSections([STOCK, USERS_ONLY], [])).toEqual([STOCK])
  })

  it("shows Início, Produtos and Conta to everyone", () => {
    expect(visibleSections(NAV_SECTIONS, []).map((s) => s.label)).toEqual([
      "Início",
      "Produtos",
      "Conta",
    ])
  })
})

function sectionNamed(label: string): NavSection {
  const section = NAV_SECTIONS.find((candidate) => candidate.label === label)
  if (!section) throw new Error(`NAV_SECTIONS lost "${label}"`)
  return section
}

describe("isInSection", () => {
  const home = sectionNamed("Início")
  const account = sectionNamed("Conta")
  it.each([
    ["/", true, false],
    ["/conta", false, true],
    ["/conta/usuarios", false, true],
    ["/contabilidade", false, false],
    // The reports have no tab: they open from Início, which stays selected.
    ["/relatorios", true, false],
    ["/relatorios/mes", true, false],
    ["/relatorios-antigos", false, false],
  ])("%s → Início %s, Conta %s", (pathname, inHome, inAccount) => {
    if (!home || !account) throw new Error("NAV_SECTIONS lost its sections")
    expect(isInSection(home, pathname)).toBe(inHome)
    expect(isInSection(account, pathname)).toBe(inAccount)
  })
})

describe("account paths", () => {
  it("lives under /conta", () => {
    expect(paths.account.root.getHref()).toBe("/conta")
    expect(paths.account.users.getHref()).toBe("/conta/usuarios")
    expect(paths.account.roles.getHref()).toBe("/conta/papeis")
  })
})

describe("catalog paths", () => {
  it("lives under /produtos, inside the Produtos section", () => {
    const products = sectionNamed("Produtos")
    expect(paths.catalog.product.getHref("p 1")).toBe("/produtos/p%201")
    expect(paths.catalog.editProduct.getHref("p-1")).toBe(
      "/produtos/p-1/editar"
    )
    const hrefs = [
      paths.catalog.products.getHref(),
      paths.catalog.newProduct.getHref(),
      paths.catalog.product.getHref("p-1"),
      paths.catalog.editProduct.getHref("p-1"),
      paths.catalog.brands.getHref(),
      paths.catalog.categories.getHref(),
    ]
    for (const href of hrefs)
      expect(isInSection(products, href), href).toBe(true)
  })
})

describe("report paths", () => {
  it("carry the stores and the month, and nothing when they are the usual ones", () => {
    const { losses, index } = paths.reports
    expect(index.getHref()).toBe("/relatorios")
    expect(losses.getHref({ allStores: false, month: null })).toBe(
      "/relatorios/perdas"
    )
    expect(losses.getHref({ allStores: true, month: "2026-11" })).toBe(
      "/relatorios/perdas?lojas=todas&mes=2026-11"
    )
  })
})
