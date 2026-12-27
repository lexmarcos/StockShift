import { describe, expect, it } from "vitest"

import type { Customer } from "@/types/api"

import { rankSuggestions } from "./suggest-customers"

function person(id: string, name: string, phone: string | null = null) {
  return {
    id,
    name,
    phone,
    archived: false,
    created_at: "2026-12-01T12:00:00Z",
  } satisfies Customer
}

describe("rankSuggestions", () => {
  it("puts the same phone first, then the same name, each once", () => {
    const other = person("c-1", "Rita Campos Lima")
    const named = person("c-2", "RITA CAMPOS")
    const phoned = person("c-3", "Ritinha", "84991112222")
    const card = { name: "Rita Campos", phone: "84991112222" }
    expect(
      rankSuggestions(card, [other, named, phoned, named]).map(({ id }) => id)
    ).toEqual(["c-3", "c-2", "c-1"])
  })

  it("doesn't take two missing phones for the same one", () => {
    const found = [person("c-1", "Outra"), person("c-2", "Rita")]
    expect(rankSuggestions({ name: "Rita", phone: null }, found)[0]?.id).toBe(
      "c-2"
    )
  })

  it("shows a few only", () => {
    const many = Array.from({ length: 9 }, (_, at) => person(`c-${at}`, "Rita"))
    expect(rankSuggestions({ name: "Rita", phone: null }, many)).toHaveLength(6)
  })
})
