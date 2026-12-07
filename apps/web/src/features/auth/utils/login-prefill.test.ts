import { describe, expect, it } from "vitest"

import { readLoginPrefill } from "./login-prefill"

describe("readLoginPrefill", () => {
  it("reads the e-mail from router state", () => {
    expect(readLoginPrefill({ email: "ana@acme.com" })).toBe("ana@acme.com")
  })

  it.each([null, undefined, "ana@acme.com", {}, { email: 42 }])(
    "ignores %s",
    (state) => {
      expect(readLoginPrefill(state)).toBeUndefined()
    }
  )
})
