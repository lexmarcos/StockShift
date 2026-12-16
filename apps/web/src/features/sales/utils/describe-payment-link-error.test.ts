import { describe, expect, it } from "vitest"

import { ApiError, NetworkError } from "@/lib/api-client"

import {
  linkErrorMessage,
  linkMovedOn,
  linksNotConfigured,
  unsoldWords,
} from "./describe-payment-link-error"
import { refusalWords, saleUnitConflict } from "./describe-sales-error"

// The details quoted here are apps/api's own (sales `app/error.rs`,
// `app/payment_links.rs`, `domain/payment_link.rs`; migrations 0026, 0027).
function apiError(status: number, detail: string): ApiError {
  return new ApiError(status, detail, null)
}

const plain = (text: string) => text.replace(/\s/g, " ")

describe("linkErrorMessage", () => {
  it.each([
    [
      503,
      "payment links are not configured",
      "Cobrar por link não está ligado no StockShift. Receba de outra forma.",
    ],
    [503, "busy", "Servidor ocupado. Tente de novo em instantes."],
    [
      422,
      "a payment link charges at least 100 cents, got a total of 99 cents",
      "O InfinitePay só cobra por link a partir de R$ 1,00.",
    ],
    [
      409,
      "idempotency key k-1 was already used by another request",
      "Não deu para gerar o link. Toque em “Cobrar por link” de novo.",
    ],
    [
      409,
      "payment link l-1 can't get an address: it already has one",
      "Este link já tem endereço.",
    ],
    [
      409,
      "payment link l-1 can't get an address: it expired",
      "Este link já venceu.",
    ],
    [
      409,
      "payment link l-1 can't get an address: it was given up",
      "Alguém já desistiu deste link.",
    ],
    [
      409,
      "payment link l-1 can't get an address: it was already paid",
      "Este link já foi marcado como pago.",
    ],
    [
      409,
      "payment link l-1 can't be paid: it was already refunded",
      "O dinheiro deste link já foi devolvido.",
    ],
    [
      409,
      "payment link l-1 can't be cancelled: it was already confirmed as paid",
      "Este link já foi marcado como pago.",
    ],
    [
      409,
      "payment link l-1 can't be refunded: it already made a sale",
      "Este link já virou venda.",
    ],
    [
      409,
      "payment link l-1 can't be sold: it was never confirmed as paid",
      "Este link ainda não foi marcado como pago.",
    ],
    [
      404,
      "payment link l-1 not found",
      "Este link não foi encontrado nas suas lojas.",
    ],
    [
      409,
      "customer c-1 is archived; unarchive them to sell to them",
      "Este cliente está arquivado. Reative o cadastro dele em Clientes ou escolha outro.",
    ],
  ])("says %d %s in pt-BR", (status, detail, message) => {
    expect(plain(linkErrorMessage(apiError(status, detail)))).toBe(message)
  })

  it("knows off from any other 503", () => {
    const off = "payment links are not configured"
    expect(linksNotConfigured(apiError(503, off))).toBe(true)
    expect(linksNotConfigured(apiError(503, "busy"))).toBe(false)
    expect(linksNotConfigured(new NetworkError("/x", null))).toBe(false)
  })

  it("knows a link someone else decided from a refused sale", () => {
    const moved = "payment link l-1 can't be cancelled: it already made a sale"
    expect(linkMovedOn(apiError(409, moved))).toBe(true)
    expect(linkMovedOn(apiError(409, "unit X can't be sold: no"))).toBe(false)
  })
})

describe("a unit a link can't take", () => {
  it.each([
    [
      "unit 7K3QX9M can't be sold: reserved by a payment link until 2026-12-17T18:10:00Z",
      "está reservada num link de pagamento até 17/12 às 15:10",
    ],
    [
      "unit 7K3QX9M is reserved by a payment link until 2026-12-17T18:10:00Z",
      "está reservada num link de pagamento até 17/12 às 15:10",
    ],
    [
      "unit 7K3QX9M expires on 2026-12-16, before the payment link does",
      "vence em 16/12/2026, antes do prazo do link de pagamento",
    ],
  ])("reads %s", (detail, why) => {
    expect(saleUnitConflict(apiError(409, detail))).toEqual({
      code: "7K3QX9M",
      why,
    })
  })

  it("says the same to a scan", () => {
    expect(
      refusalWords("reserved by a payment link until 2026-12-17T18:10:00Z")
    ).toBe("está reservada num link de pagamento até 17/12 às 15:10")
  })
})

describe("unsoldWords", () => {
  it("names the unit and why, whatever the reason", () => {
    expect(
      unsoldWords({
        reason: "unit_unavailable",
        detail: "unit 7K3QX9M can't be sold: already written off",
      })
    ).toBe("A unidade 7K3QX9M já foi baixada.")
  })

  it("has words for a detail it doesn't know", () => {
    expect(
      unsoldWords({
        reason: "unit_unavailable",
        detail: "only 1 of 2 units can be reached to be sold",
      })
    ).toBe("Algum dos itens não pode mais ser vendido nesta loja.")
    expect(unsoldWords({ reason: "refused", detail: "something new" })).toBe(
      "O StockShift não aceitou esta venda. Tente de novo ou devolva o dinheiro."
    )
  })

  it("says what to reactivate", () => {
    expect(
      unsoldWords({
        reason: "customer_archived",
        detail: "customer c-1 is archived; unarchive them to sell to them",
      })
    ).toMatch(/^O cliente está arquivado\./)
    expect(
      unsoldWords({
        reason: "refused",
        detail: "store s-1 is archived; unarchive it before adding stock",
      })
    ).toMatch(/^A loja está arquivada\./)
  })

  it("says it had been given up", () => {
    expect(
      unsoldWords({
        reason: "given_up",
        detail: "it was given up before its payment was confirmed",
      })
    ).toMatch(/^Vocês tinham desistido deste link/)
  })
})
