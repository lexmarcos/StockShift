import { describe, expect, it } from "vitest"

import { ApiError, NetworkError } from "@/lib/api-client"
import { SessionNotKeptError } from "@/lib/auth"

import {
  describeLoginError,
  describeSignupError,
  fieldOfValidationDetail,
} from "./describe-auth-error"

const offline = new NetworkError("/auth/login", new TypeError("fetch failed"))

describe("describeLoginError", () => {
  it("answers 401 with one message for every cause", () => {
    expect(
      describeLoginError(new ApiError(401, "invalid email or password", null))
    ).toEqual({
      at: "form",
      message: "E-mail ou senha incorretos.",
    })
  })

  it("counts the minutes from Retry-After on 429", () => {
    expect(
      describeLoginError(new ApiError(429, "too many attempts", 900)).message
    ).toBe("Muitas tentativas. Tente de novo em 15 minutos.")
  })

  it("maps 503, network and a dropped session", () => {
    expect(describeLoginError(new ApiError(503, "busy", null)).message).toBe(
      "Servidor ocupado. Tente de novo em instantes."
    )
    expect(describeLoginError(offline).message).toMatch(
      /^Sem conexão com o servidor/
    )
    expect(describeLoginError(new SessionNotKeptError()).message).toMatch(
      /Permita cookies/
    )
  })
})

describe("describeSignupError", () => {
  it("turns 409 into the taken-email placement", () => {
    expect(
      describeSignupError(new ApiError(409, "email already registered", null))
    ).toEqual({
      at: "email-taken",
      message: "Este e-mail já tem conta.",
    })
  })

  it("puts a 422 at the field the API named", () => {
    expect(
      describeSignupError(
        new ApiError(422, 'display_name "" is invalid: must not be blank', null)
      )
    ).toEqual({
      at: "field",
      field: "display_name",
      message: "Nome inválido. Use até 100 caracteres, em uma linha.",
    })
  })

  it("keeps a 422 without a field at the form", () => {
    expect(
      describeSignupError(
        new ApiError(422, "unexpected content after the JSON body", null)
      ).at
    ).toBe("form")
  })

  it("maps 503 and network like login does", () => {
    expect(describeSignupError(new ApiError(503, "busy", null)).message).toBe(
      "Servidor ocupado. Tente de novo em instantes."
    )
    expect(describeSignupError(offline).message).toMatch(/^Sem conexão/)
  })
})

describe("fieldOfValidationDetail", () => {
  it.each([
    ['email "x" is invalid: expected exactly one @', "email"],
    ["password has 3 characters, expected at least 10", "password"],
    ['company_name "" is invalid: must not be blank', "company_name"],
    [
      'display_name "a\\n" is invalid: must not contain control characters',
      "display_name",
    ],
    ["could not read the request body", null],
  ])("%s → %s", (detail, field) => {
    expect(fieldOfValidationDetail(detail)).toBe(field)
  })
})
