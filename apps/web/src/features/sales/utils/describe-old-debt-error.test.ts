import { describe, expect, it } from "vitest"

import { ApiError } from "@/lib/api-client"

import {
  alreadyVoided,
  keyTaken,
  oldDebtMessage,
} from "./describe-old-debt-error"
import {
  cardCustomerErrorMessage,
  recordDebtErrorMessage,
  salesErrorMessage,
} from "./describe-sales-error"

const FIX = "Corrija o arquivo da ficha e tente de novo."

// The details below are the API's, word for word.
describe("old debt refusals", () => {
  it.each([
    [
      409,
      "customer 0193 already has an old debt in this store; void it to record another",
      "Esta pessoa já tem uma dívida antiga registrada nesta loja. Se ela estiver errada, anule na página da pessoa antes de registrar outra.",
    ],
    [
      409,
      "customer 0193 is archived; unarchive them to record what they owe",
      "Este cadastro está arquivado. Reative em Clientes antes de registrar a dívida.",
    ],
    [
      409,
      "old debt 0193 is already voided",
      "Esta dívida antiga já foi anulada.",
    ],
    [
      409,
      "old debt 0193 can't be voided: payments already settled 5000 cents of it",
      "Um pagamento já abateu R$ 50,00 desta dívida: ela não pode mais ser anulada.",
    ],
    [
      409,
      "old debt 0193 changes only by being voided",
      "Uma dívida antiga registrada não muda. Anule e registre de novo.",
    ],
    [
      404,
      "old debt 0193 not found",
      "Esta dívida antiga não foi encontrada nas suas lojas.",
    ],
    [
      422,
      "the balance is 14000 cents but the card adds up to 15000 cents (4000 before the first line + 12000 bought - 1000 paid)",
      `A soma da ficha não fecha: o saldo diz R$ 140,00, mas as linhas somam R$ 150,00. ${FIX}`,
    ],
    [
      422,
      "old debt 0193: the balance is 14000 cents but the card adds up to -100 cents",
      `A soma da ficha não fecha: o saldo diz R$ 140,00, mas as linhas somam -R$ 1,00. ${FIX}`,
    ],
    [
      422,
      "old debt 0193 was recorded with 3 lines, has 2",
      "A ficha não foi salva por inteiro. Tente de novo.",
    ],
    [
      422,
      "old debt 0193: a line of 2026-03-02 is after its balance's day, 2026-03-01",
      `Uma linha da ficha é de 02/03/2026, depois da data do saldo (01/03/2026). ${FIX}`,
    ],
    [
      422,
      "as_of is 2026-12-28; it must be between 2000-01-01 and 2026-12-27 (today)",
      "Data do saldo: escolha uma data entre 01/01/2000 e 27/12/2026.",
    ],
    [
      422,
      "due_on is 2040-01-01; it must be between 2000-01-01 and 2031-12-27 (5 years from today)",
      "Prazo: escolha uma data entre 01/01/2000 e 27/12/2031.",
    ],
    [
      422,
      "lines[2].happened_on is 2026-03-02; it must be between 2000-01-01 and 2026-03-01 (as_of)",
      "Linha 3: escolha uma data entre 01/01/2000 e 01/03/2026.",
    ],
    [
      422,
      'as_of "x" is not a date in YYYY-MM-DD form',
      "Escolha a data do saldo.",
    ],
    [
      422,
      'due_on "x" is not a date in YYYY-MM-DD form',
      "Escolha a data do prazo, ou deixe sem prazo.",
    ],
    [
      422,
      'lines[0].happened_on "x" is not a date in YYYY-MM-DD form',
      `Linha 1: a data não existe. ${FIX}`,
    ],
    [
      422,
      'lines[0].kind "gift" is unknown, expected purchase or payment',
      `Linha 1: diga se é compra ou pagamento. ${FIX}`,
    ],
    [
      422,
      "lines[0].amount_cents must be > 0, got 0",
      `Linha 1: o valor tem de ser maior que zero. ${FIX}`,
    ],
    [
      422,
      'lines[0].description "abc" is invalid: longer than 200 characters',
      `Linha 1: a descrição passa de 200 caracteres. ${FIX}`,
    ],
    [
      422,
      'lines[0].description "a" is invalid: must be a single line without control characters',
      `Linha 1: a descrição tem algo que o app não aceita. ${FIX}`,
    ],
    [
      422,
      "opening_cents must be >= 0, got -1",
      `O valor antes da primeira linha não pode ser negativo. ${FIX}`,
    ],
    [
      422,
      "lines must have at most 300 entries, got 301",
      "A ficha passa de 300 linhas. Registre só o saldo, sem as linhas.",
    ],
    [
      422,
      'note "abc" is invalid: longer than 500 characters',
      "A observação passa de 500 caracteres. Encurte o texto.",
    ],
  ])("%i %s", (status, detail, message) => {
    const words = salesErrorMessage(new ApiError(status, detail, null))
    expect(words.replace(/\s/g, " ")).toBe(message)
  })

  it("leaves other details to the other words", () => {
    expect(oldDebtMessage("sale 0193 is already cancelled")).toBeNull()
  })
})

describe("what a refusal means", () => {
  const KEY = "idempotency key 0193 was already used by another request"

  it("tells an already voided debt and a taken key apart", () => {
    const voided = new ApiError(409, "old debt 0193 is already voided", null)
    expect(alreadyVoided(voided)).toBe(true)
    expect(keyTaken(voided)).toBe(false)
    expect(keyTaken(new ApiError(409, KEY, null))).toBe(true)
    expect(alreadyVoided(new Error("network"))).toBe(false)
  })

  it("speaks of the debt when its key was taken", () => {
    expect(recordDebtErrorMessage(new ApiError(409, KEY, null))).toBe(
      "Não deu para registrar a dívida. Toque em “Registrar dívida” de novo."
    )
    expect(
      recordDebtErrorMessage(new ApiError(404, "old debt x not found", null))
    ).toBe("Esta dívida antiga não foi encontrada nas suas lojas.")
  })

  it("says where to look for whoever has the card's phone", () => {
    const taken =
      "phone 84991112222 already belongs to another customer; search by it to find them"
    expect(cardCustomerErrorMessage(new ApiError(409, taken, null))).toBe(
      "O telefone (84) 99111-2222 já é de outro cadastro. Busque por ele e escolha a pessoa; se não aparecer, o cadastro está arquivado: reative em Clientes."
    )
  })
})
