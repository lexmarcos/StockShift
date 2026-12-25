import { describe, expect, it } from "vitest"

import type { RoleView } from "@/types/api"

import { permissionLabel } from "./permission-labels"
import {
  roleChoices,
  rolePermissionSummary,
  userCountLabel,
} from "./role-choices"
import { isDefaultRole, isOwnerRole } from "./role-kinds"

const role = (overrides: Partial<RoleView>): RoleView => ({
  id: "r1",
  name: "Conferente",
  permissions: [],
  system_key: null,
  user_count: 0,
  ...overrides,
})

describe("permissionLabel", () => {
  it("names the known codes in pt-BR", () => {
    expect(permissionLabel("users.manage")).toBe("Gerenciar usuários")
    expect(permissionLabel("roles.manage")).toBe("Gerenciar papéis")
    expect(permissionLabel("stock.manage")).toBe(
      "Dar entrada e baixa no estoque"
    )
    expect(permissionLabel("stores.manage")).toBe(
      "Gerenciar lojas, equipes e preços por loja"
    )
    expect(permissionLabel("reports.view")).toBe(
      "Ver relatórios de vendas e de estoque"
    )
  })

  it("shows a code it doesn't know yet as the code", () => {
    expect(permissionLabel("stock.adjust")).toBe("stock.adjust")
  })
})

describe("rolePermissionSummary", () => {
  it("says the owner has everything, whatever the list", () => {
    expect(
      rolePermissionSummary(role({ system_key: "owner", permissions: [] }))
    ).toBe("Dono tem todas as permissões")
  })

  it("lists labels, or says there are none", () => {
    expect(
      rolePermissionSummary(role({ permissions: ["roles.manage", "x.y"] }))
    ).toBe("Gerenciar papéis, x.y")
    expect(rolePermissionSummary(role({}))).toBe("Nenhuma permissão")
  })
})

describe("roleChoices", () => {
  it("offers each role by name with what it allows", () => {
    expect(roleChoices([role({ permissions: ["users.manage"] })])).toEqual([
      { value: "r1", label: "Conferente", description: "Gerenciar usuários" },
    ])
  })
})

describe("userCountLabel", () => {
  it.each([
    [0, "Nenhum usuário"],
    [1, "1 usuário"],
    [3, "3 usuários"],
  ])("%i → %s", (count, label) => {
    expect(userCountLabel(count)).toBe(label)
  })
})

describe("role kinds", () => {
  it("tells owner, default and custom roles apart by system key, not name", () => {
    expect(isOwnerRole(role({ name: "Chefe", system_key: "owner" }))).toBe(true)
    expect(isOwnerRole(role({ name: "Dono" }))).toBe(false)
    expect(isDefaultRole(role({ system_key: "seller" }))).toBe(true)
    expect(isDefaultRole(role({ system_key: undefined }))).toBe(false)
    expect(isDefaultRole(role({}))).toBe(false)
  })
})
