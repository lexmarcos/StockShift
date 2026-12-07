import { describe, expect, it } from "vitest"

import { toSafeRedirect } from "./safe-redirect"

describe("toSafeRedirect", () => {
  it("keeps paths inside the app, with their query", () => {
    expect(toSafeRedirect("/estoque?lote=7")).toBe("/estoque?lote=7")
  })

  it.each([
    null,
    undefined,
    "",
    "estoque",
    "https://evil.test",
    "//evil.test",
    "/\\evil.test",
  ])("sends %s home", (raw) => {
    expect(toSafeRedirect(raw)).toBe("/")
  })
})
