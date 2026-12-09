import { describe, expect, it } from "vitest"

import { inverseAccess } from "./set-user-access"
import { roleChanges } from "./update-role"
import { userChanges } from "./update-user"

const ana = {
  display_name: "Ana",
  roles: [
    { id: "a", name: "Dono" },
    { id: "b", name: "Gerente" },
  ],
}

describe("userChanges", () => {
  it("is null when nothing changed, whatever the role order", () => {
    expect(
      userChanges(ana, { display_name: "Ana", role_ids: ["b", "a"] })
    ).toBeNull()
  })

  it("sends only the name when only the name changed", () => {
    expect(
      userChanges(ana, { display_name: "Ana Lima", role_ids: ["a", "b"] })
    ).toEqual({
      display_name: "Ana Lima",
    })
  })

  it("sends the whole role set when it changed", () => {
    expect(userChanges(ana, { display_name: "Ana", role_ids: ["a"] })).toEqual({
      role_ids: ["a"],
    })
  })
})

describe("roleChanges", () => {
  const role = { name: "Conferente", permissions: ["users.manage"] }

  it("is null when nothing changed", () => {
    expect(
      roleChanges(role, { name: "Conferente", permissions: ["users.manage"] })
    ).toBeNull()
  })

  it("sends what changed", () => {
    expect(
      roleChanges(role, { name: "Conferência", permissions: ["users.manage"] })
    ).toEqual({
      name: "Conferência",
    })
    expect(roleChanges(role, { name: "Conferente", permissions: [] })).toEqual({
      permissions: [],
    })
  })
})

describe("inverseAccess", () => {
  it("undoes each change", () => {
    expect(inverseAccess("disable")).toBe("enable")
    expect(inverseAccess("enable")).toBe("disable")
  })
})
