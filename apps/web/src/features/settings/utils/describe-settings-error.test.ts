import { describe, expect, it } from "vitest"

import { ApiError, NetworkError } from "@/lib/api-client"

import { settingsErrorMessage } from "./describe-settings-error"

describe("settingsErrorMessage", () => {
  it("says the permission is gone on a 403", () => {
    const error = new ApiError(403, "missing permission: settings.manage", null)

    expect(settingsErrorMessage(error)).toBe(
      "Você não pode mais alterar as configurações da empresa. Peça a quem administra a empresa."
    )
  })

  it("asks to reload on the API's 422 (a value the page never offers)", () => {
    const error = new ApiError(
      422,
      "units_per_roll_label 3 is invalid: expected 1 or 2",
      null
    )

    expect(settingsErrorMessage(error)).toMatch(/Recarregue a página/)
  })

  it("never shows the API's English detail", () => {
    const errors = [
      new ApiError(500, "database is down", null),
      new NetworkError("/company/settings", new Error("offline")),
    ]

    for (const error of errors)
      expect(settingsErrorMessage(error)).not.toMatch(/database|offline/)
  })
})
