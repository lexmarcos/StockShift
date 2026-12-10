import { describe, expect, it } from "vitest"

import {
  hasAnyPermission,
  hasPermission,
  PERMISSIONS,
  SALES_READERS,
} from "./authorization"

describe("permission checks", () => {
  it("reads sales with either sales permission, like the API's AnyOf", () => {
    expect(
      hasAnyPermission({ permissions: ["sales.cancel"] }, SALES_READERS)
    ).toBe(true)
    expect(
      hasAnyPermission({ permissions: ["sales.create"] }, SALES_READERS)
    ).toBe(true)
    expect(
      hasAnyPermission({ permissions: ["costs.view"] }, SALES_READERS)
    ).toBe(false)
  })

  it("checks one permission", () => {
    const seller = { permissions: ["sales.create"] }
    expect(hasPermission(seller, PERMISSIONS.salesCreate)).toBe(true)
    expect(hasPermission(seller, PERMISSIONS.costsView)).toBe(false)
  })
})
