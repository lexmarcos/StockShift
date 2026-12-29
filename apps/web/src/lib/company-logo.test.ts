import { expect, it } from "vitest"

import { companyLogoSrc } from "./company-logo"

it("goes through the same-origin API prefix", () => {
  expect(companyLogoSrc({ url: "/company/logo/abc" })).toBe(
    "/api/company/logo/abc"
  )
})
