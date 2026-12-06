// Guard test for the cross-feature import rule: each case tries to break it.
import { describe, expect, it } from "vitest"

import {
  crossFeatureViolation,
  featureOf,
  resolveSpecifier,
} from "./feature-boundaries.js"

const SALES_FILE = "/repo/apps/web/src/features/sales/components/sales-list.tsx"

describe("featureOf", () => {
  it("returns the feature folder for files under src/features", () => {
    expect(featureOf("/r/src/features/products/api/get-products.ts")).toBe(
      "products"
    )
  })

  it("returns null outside src/features", () => {
    expect(featureOf("/r/src/components/ui/button.tsx")).toBeNull()
  })
})

describe("resolveSpecifier", () => {
  it("resolves the @/ alias against the importer's src folder", () => {
    expect(resolveSpecifier(SALES_FILE, "@/lib/utils")).toBe(
      "/repo/apps/web/src/lib/utils"
    )
  })

  it("ignores package imports", () => {
    expect(resolveSpecifier(SALES_FILE, "react")).toBeNull()
  })
})

describe("crossFeatureViolation", () => {
  it.each([
    ["alias into another feature", "@/features/products/api/get-products"],
    ["relative path into another feature", "../../products/api/get-products"],
    ["the features root", "@/features"],
  ])("rejects %s", (_case, specifier) => {
    expect(crossFeatureViolation(SALES_FILE, specifier)).toContain(
      `"${specifier}"`
    )
  })

  it.each([
    ["own feature via relative path", "../api/get-sales"],
    ["own feature via alias", "@/features/sales/api/get-sales"],
    ["shared code", "@/components/ui/button"],
    ["a package", "react"],
  ])("allows %s", (_case, specifier) => {
    expect(crossFeatureViolation(SALES_FILE, specifier)).toBeNull()
  })

  it("does not apply to files outside features", () => {
    expect(
      crossFeatureViolation(
        "/r/src/app/routes/sales.tsx",
        "@/features/sales/api/get-sales"
      )
    ).toBeNull()
  })
})
