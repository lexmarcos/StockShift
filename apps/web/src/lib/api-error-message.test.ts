import { describe, expect, it } from "vitest"

import { ApiError, NetworkError } from "./api-client"
import { apiErrorMessage, tooManyAttemptsMessage } from "./api-error-message"

describe("tooManyAttemptsMessage", () => {
  it.each([
    [900, "Muitas tentativas. Tente de novo em 15 minutos."],
    [61, "Muitas tentativas. Tente de novo em 2 minutos."],
    [60, "Muitas tentativas. Tente de novo em 1 minuto."],
    [5, "Muitas tentativas. Tente de novo em 1 minuto."],
    [null, "Muitas tentativas. Tente de novo mais tarde."],
  ])("Retry-After %s s → %s", (seconds, message) => {
    expect(tooManyAttemptsMessage(seconds)).toBe(message)
  })
})

describe("apiErrorMessage", () => {
  it("names a network failure", () => {
    expect(
      apiErrorMessage(
        new NetworkError("/auth/me", new TypeError("fetch failed"))
      )
    ).toBe("Sem conexão com o servidor. Confira a internet e tente de novo.")
  })

  it("maps 429 and 503", () => {
    expect(apiErrorMessage(new ApiError(429, "too many", 120))).toBe(
      "Muitas tentativas. Tente de novo em 2 minutos."
    )
    expect(apiErrorMessage(new ApiError(503, "busy", null))).toBe(
      "Servidor ocupado. Tente de novo em instantes."
    )
  })

  it("falls back to a generic pt-BR sentence, never the English detail", () => {
    const message = apiErrorMessage(
      new ApiError(500, "internal error: db down", null)
    )

    expect(message).toBe(
      "O servidor não conseguiu responder. Tente de novo em instantes."
    )
    expect(apiErrorMessage(new Error("boom"))).toBe(message)
  })
})
