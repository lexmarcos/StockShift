import { describe, expect, it } from "vitest"

import { ApiError, NetworkError } from "@/lib/api-client"

import { describePasswordError } from "./describe-password-error"

describe("describePasswordError", () => {
  it.each<[string, string, object]>([
    [
      "a wrong current password",
      "current_password is incorrect",
      {
        at: "field",
        field: "current_password",
        message: "Senha atual incorreta.",
      },
    ],
    [
      "a new password equal to the current one",
      "new_password must differ from current_password",
      {
        at: "field",
        field: "new_password",
        message: "A nova senha precisa ser diferente da atual.",
      },
    ],
    [
      "a new password outside the policy",
      "new_password: password has 3 characters, expected 10 to 128",
      {
        at: "field",
        field: "new_password",
        message: "A nova senha precisa ter de 10 a 128 caracteres.",
      },
    ],
    [
      "a 422 that names no field",
      "body is invalid",
      {
        at: "form",
        message:
          "Alguns dados não foram aceitos. Confira os campos e tente de novo.",
      },
    ],
  ])("puts %s at its place (422)", (_case, detail, placement) => {
    expect(describePasswordError(new ApiError(422, detail, null))).toEqual(
      placement
    )
  })

  it.each<[string, unknown, string]>([
    [
      "a concurrent change (409)",
      new ApiError(409, "changed by another request", null),
      "Sua senha acabou de ser alterada em outro lugar. Recarregue a página e tente de novo.",
    ],
    [
      "too many attempts (429)",
      new ApiError(429, "too many attempts", 600),
      "Muitas tentativas. Tente de novo em 10 minutos.",
    ],
    [
      "a busy server (503)",
      new ApiError(503, "busy", null),
      "Servidor ocupado. Tente de novo em instantes.",
    ],
    [
      "no connection",
      new NetworkError("/auth/password", new TypeError("fetch failed")),
      "Sem conexão com o servidor. Confira a internet e tente de novo.",
    ],
    [
      "an ended session (401)",
      new ApiError(401, "authentication required", null),
      "Sua sessão terminou. Entre de novo.",
    ],
  ])("explains %s above the button", (_case, error, message) => {
    expect(describePasswordError(error)).toEqual({ at: "form", message })
  })
})
