import { describe, expect, it } from "vitest"

import { catalogNameSchema } from "./get-brands"

describe("catalogNameSchema", () => {
  it("takes up to 60 characters, the API's limit for brand and category names", () => {
    expect(catalogNameSchema.safeParse(` ${"x".repeat(60)} `).success).toBe(
      true
    )
    const tooLong = catalogNameSchema.safeParse("x".repeat(61))
    expect(tooLong.error?.issues.map((issue) => issue.message)).toEqual([
      "Use até 60 caracteres.",
    ])
  })

  it("asks for a name when only spaces were typed", () => {
    const blank = catalogNameSchema.safeParse("   ")
    expect(blank.error?.issues.map((issue) => issue.message)).toEqual([
      "Informe o nome.",
    ])
  })
})
