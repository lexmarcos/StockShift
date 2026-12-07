import { describe, expect, it } from "vitest"

import { changePasswordInputSchema } from "./change-password"

function errorsByField(input: {
  current_password: string
  new_password: string
}): Record<string, string[]> {
  const result = changePasswordInputSchema.safeParse(input)
  const errors: Record<string, string[]> = {}
  for (const issue of result.error?.issues ?? []) {
    const field = String(issue.path[0])
    errors[field] = [...(errors[field] ?? []), issue.message]
  }
  return errors
}

describe("changePasswordInputSchema", () => {
  it("accepts a different new password within the policy", () => {
    expect(
      errorsByField({
        current_password: "temporaria-123",
        new_password: "minha-senha-nova",
      })
    ).toEqual({})
  })

  it("asks for both passwords", () => {
    expect(errorsByField({ current_password: "", new_password: "" })).toEqual({
      current_password: ["Informe a senha atual."],
      new_password: ["A senha precisa de pelo menos 10 caracteres (tem 0)."],
    })
  })

  it("rejects a current password no account can have, sparing an attempt", () => {
    expect(
      errorsByField({
        current_password: "curta",
        new_password: "nova-senha-123",
      })
    ).toEqual({
      current_password: [
        "Senha atual incorreta. Toda senha tem de 10 a 128 caracteres.",
      ],
    })
  })

  it("caps the new password at 128 characters", () => {
    expect(
      errorsByField({
        current_password: "temporaria-123",
        new_password: "x".repeat(129),
      })
    ).toEqual({ new_password: ["Use até 128 caracteres (tem 129)."] })
  })

  it("asks for a new password different from the current one", () => {
    expect(
      errorsByField({
        current_password: "mesma-senha-123",
        new_password: "mesma-senha-123",
      })
    ).toEqual({
      new_password: ["A nova senha precisa ser diferente da atual."],
    })
  })
})
