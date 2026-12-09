import { describe, expect, it } from "vitest"

import { ApiError, NetworkError } from "@/lib/api-client"

import {
  accessErrorMessage,
  describeAccessError,
} from "./describe-access-error"

const api = (status: number, detail: string) =>
  new ApiError(status, detail, null)

// Details as the API writes them (identity manage.rs, users.rs, migration 0006).
describe("describeAccessError", () => {
  it.each([
    [
      409,
      "company 0b7d must keep at least one active owner",
      "A empresa precisa de pelo menos um Dono ativo.",
    ],
    [
      409,
      "role 9f1 is assigned to users; unassign it first",
      "Este papel está atribuído a usuários. Remova-o deles antes de apagar.",
    ],
    [
      409,
      "you can't disable yourself",
      "Você não pode desativar a própria conta.",
    ],
    [
      409,
      "you can't change your own roles; ask another manager",
      "Você não pode mudar os próprios papéis. Peça a outra pessoa que gerencia usuários.",
    ],
    [
      409,
      "change your own password with POST /auth/password",
      "Para trocar a sua senha, use Alterar senha em Conta.",
    ],
    [
      409,
      "default role Gerente can't be deleted",
      "Papéis padrão não podem ser apagados.",
    ],
    [
      409,
      "the owner role can't be renamed or deleted",
      "O papel Dono não pode ser alterado nem apagado.",
    ],
    [
      409,
      "the owner role holds every permission; its permissions can't be edited",
      "O papel Dono não pode ser alterado nem apagado.",
    ],
    [
      409,
      "something new",
      "Os dados mudaram enquanto você editava. Atualize e tente de novo.",
    ],
    [
      403,
      "role 9f1 carries permissions you do not hold",
      "Você não pode conceder permissões que não tem.",
    ],
    [
      403,
      "you do not hold permission roles.manage",
      "Você não pode conceder permissões que não tem.",
    ],
    [
      403,
      "only an owner can grant or revoke the owner role",
      "Você não pode conceder permissões que não tem.",
    ],
    [
      403,
      "only an owner can manage an owner",
      "Só um Dono pode alterar outro Dono.",
    ],
    [
      403,
      "user 1 holds permissions you do not hold",
      "Esta pessoa tem permissões que você não tem. Peça a alguém que tenha todas elas.",
    ],
    [
      403,
      "missing permission users.manage",
      "Você não tem permissão para fazer isso.",
    ],
    [
      403,
      "target must hold strictly fewer permissions",
      "Você não tem permissão para fazer isso.",
    ],
    [404, "user 1 not found", "Não encontrado (pode ter sido removido)."],
  ])("%i %s → form message", (status, detail, message) => {
    expect(describeAccessError(api(status, detail))).toEqual({
      at: "form",
      message,
    })
  })

  it.each([
    [
      409,
      "email already registered",
      "email",
      "Este e-mail já tem conta. Use outro.",
    ],
    [
      409,
      "a role with this name already exists in the company",
      "name",
      "Já existe um papel com este nome. Escolha outro.",
    ],
    [
      422,
      'email "x" is invalid: expected exactly one @',
      "email",
      "E-mail inválido. Use o formato nome@empresa.com.br.",
    ],
    [
      422,
      'display_name "" is invalid: blank',
      "display_name",
      "Nome inválido. Use até 100 caracteres, em uma linha.",
    ],
    [
      422,
      'name "" is invalid: blank',
      "name",
      "Nome inválido. Use até 100 caracteres, em uma linha.",
    ],
  ])("%i %s → at the %s field", (status, detail, field, message) => {
    expect(describeAccessError(api(status, detail))).toEqual({
      at: "field",
      field,
      message,
    })
  })

  it("keeps a 422 that names no field for the whole form", () => {
    expect(describeAccessError(api(422, 'unknown permission "x"'))).toEqual({
      at: "form",
      message:
        "Alguns dados não foram aceitos. Confira os campos e tente de novo.",
    })
  })

  it("leaves 429, 503 and offline to the shared mapper", () => {
    expect(accessErrorMessage(new ApiError(429, "slow down", 120))).toBe(
      "Muitas tentativas. Tente de novo em 2 minutos."
    )
    expect(accessErrorMessage(api(503, "busy"))).toBe(
      "Servidor ocupado. Tente de novo em instantes."
    )
    expect(
      accessErrorMessage(new NetworkError("/users", new TypeError("x")))
    ).toMatch(/^Sem conexão com o servidor\./)
  })

  it("never shows the API's English text", () => {
    const detail = "some brand new english sentence"
    for (const status of [400, 403, 404, 409, 422, 500]) {
      expect(accessErrorMessage(api(status, detail))).not.toContain(detail)
    }
  })
})
