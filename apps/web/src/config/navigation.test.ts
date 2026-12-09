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

  it("shows Início and Conta to everyone today", () => {
    expect(visibleSections(NAV_SECTIONS, []).map((s) => s.label)).toEqual([
      "Início",
      "Conta",
    ])
  })
})

describe("isInSection", () => {
  const [home, account] = NAV_SECTIONS
  it.each([
    ["/", true, false],
    ["/conta", false, true],
    ["/conta/usuarios", false, true],
    ["/contabilidade", false, false],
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
