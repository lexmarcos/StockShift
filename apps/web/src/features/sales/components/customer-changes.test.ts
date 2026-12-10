import { describe, expect, it } from "vitest"

import type { Customer } from "@/types/api"

import { customerChanges } from "./customer-form-screen"

const MARIA: Customer = {
  id: "c-1",
  name: "Maria Souza",
  phone: "84998765432",
  archived: false,
  created_at: "2026-12-01T12:00:00Z",
}

describe("customerChanges", () => {
  it("sends nothing when nothing changed, however the phone is written", () => {
    expect(
      customerChanges(MARIA, {
        name: " Maria Souza ",
        phone: "(84) 99876-5432",
      })
    ).toEqual({})
  })

  it("sends only the changed name, or a blank phone to remove it", () => {
    expect(
      customerChanges(MARIA, { name: "Maria José", phone: "84998765432" })
    ).toEqual({ name: "Maria José" })
    expect(customerChanges(MARIA, { name: "Maria Souza", phone: "" })).toEqual({
      phone: "",
    })
    expect(
      customerChanges(
        { ...MARIA, phone: null },
        { name: "Maria Souza", phone: "84 3321-1234" }
      )
    ).toEqual({ phone: "8433211234" })
  })
})
