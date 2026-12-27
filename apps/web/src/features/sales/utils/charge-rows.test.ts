import { describe, expect, it } from "vitest"

import type { CardCharge } from "@/types/api"

import { chargeIntoDraft, draftHolds } from "./charge-draft"
import { chargeGap, discountMore } from "./charge-gap"
import {
  addCharge,
  approvedCents,
  forgetCharge,
  releaseCharge,
  settleCharge,
  startCharge,
  unansweredIndex,
} from "./charge-rows"
import { installmentOptions } from "./charge-terms"
import { addRow } from "./payment-rows"
import {
  loadSaleDraft,
  newSaleDraft,
  saleDraftKey,
  startSaleIn,
  type SaleDraft,
} from "./sale-draft"
import {
  PAYMENT_WORDS,
  rowAmountCents,
  settleRows,
  UNCHOSEN_ROW,
  type PaymentRow,
} from "./sale-money"
import { saleProblem, saleRequest } from "./sale-request"

const CHARGE: CardCharge = {
  id: "charge-1",
  order_ref: "ss-2222222222222222222",
  store_id: "store-natal",
  method: "credit_card",
  amount_cents: 10_000,
  installments: 3,
  status: "open",
  codes: null,
  created_at: "2026-12-15T12:00:00Z",
  sale_id: null,
}
const CARD: PaymentRow = { method: "credit_card", amount: "" }
const TERMS = { key: "k-1", amountCents: 10_000, installments: 3 }
const open = startCharge([CARD], 0, TERMS)
const settled = (change: Partial<CardCharge>) =>
  settleCharge(open, "k-1", { ...CHARGE, ...change })
const approved = settled({ status: "approved" })

function draftOf(payments: PaymentRow[], priceCents = 10_000): SaleDraft {
  return {
    ...newSaleDraft(() => "sale-key"),
    storeId: "store-natal",
    lines: [
      {
        code: "7K3QX9M",
        variant: {
          id: "v-1",
          label: null,
          product: { id: "p-1", name: "Kaiak", brand: null },
        },
        lot: { id: "lot-1", code: null, expires_on: null },
        priceCents,
        photoUrl: null,
      },
    ],
    payments,
  }
}

describe("a charge on a payment row", () => {
  it("is worth what was charged, whatever the total becomes", () => {
    expect(rowAmountCents(approved, 0, 12_000)).toBe(10_000)
    expect(settleRows(approved, 10_000, PAYMENT_WORDS)).toEqual({
      ok: true,
      rows: [
        {
          method: "credit_card",
          amount_cents: 10_000,
          charge_id: "charge-1",
        },
      ],
    })
    for (const total of [9_999, 10_001, 0])
      expect(settleRows(approved, total, PAYMENT_WORDS).ok).toBe(false)
  })

  it("keeps its amount when the payment is split", () => {
    const split = addRow(approved)
    expect(split).toHaveLength(2)
    expect(rowAmountCents(split, 0, 12_000)).toBe(10_000)
  })

  it("follows the API's status, never its codes", () => {
    const codes = {
      nsu: "3e8c3b1e-6d4b-43fd-98e7-0f16e6584b5a",
      aut: "QDSLRR",
      card_brand: "visa",
      returned_at: "2026-12-15T12:01:00Z",
    }
    const back = settled({ codes })
    expect(unansweredIndex(back)).toBe(0)
    expect(approvedCents(back)).toBe(0)
    expect(approvedCents(approved)).toBe(10_000)
    expect(settled({ status: "approved", sale_id: "s-1" })[0]).toMatchObject({
      charge: { status: "used", saleId: "s-1" },
    })
  })

  it("only pays the sale once approved", () => {
    expect(saleProblem(draftOf(open))).toBe(
      "Diga primeiro se a cobrança no InfinitePay aprovou."
    )
    for (const change of [
      { status: "declined" },
      { status: "refunded" },
      { status: "approved", sale_id: "s-1" },
    ] as const)
      expect(saleProblem(draftOf(settled(change)))).toMatch(/não vale/)
    expect(saleRequest(draftOf(approved))).toMatchObject({
      payments: [{ charge_id: "charge-1" }],
    })
  })

  it("leaves a plain row, or no row, behind it", () => {
    // The installments she chose are still her choice.
    expect(forgetCharge(approved, 0)).toEqual([
      { ...CARD, cardInstallments: 3 },
    ])
    expect(releaseCharge(approved, "k-1")).toEqual([UNCHOSEN_ROW])
    const split = [...approved, { method: "cash", amount: "5,00" } as const]
    expect(releaseCharge(split, "k-1")).toEqual([
      { method: "cash", amount: "5,00" },
    ])
    expect(forgetCharge(split, 0)[0]).toEqual({
      method: "credit_card",
      amount: "100,00",
      cardInstallments: 3,
    })
  })
})

describe("installmentOptions", () => {
  it("offers 1 to 12, each of R$ 1,00 at least", () => {
    const options = installmentOptions(10_000)
    expect(options).toHaveLength(12)
    expect(options[2]?.label).toBe("3x de R$\u00a033,33")
    expect(installmentOptions(299).map((o) => o.value)).toEqual(["1", "2"])
    expect(installmentOptions(100)).toHaveLength(1)
  })
})

describe("the gap after the card was charged", () => {
  it("says how much is missing, and the discount closes it", () => {
    const draft: SaleDraft = {
      ...draftOf(approved, 12_000),
      discount: { kind: "percent", text: "10" },
    }
    expect(chargeGap(draft)).toEqual({
      kind: "short",
      totalCents: 10_800,
      paidCents: 10_000,
      missing: 800,
    })
    const closed = discountMore(draft, 800)
    expect(closed.discount).toEqual({ kind: "cents", text: "20,00" })
    expect(chargeGap(closed)).toBeNull()
    expect(saleProblem(closed)).toBeNull()
  })

  it("says how much the card paid over", () => {
    expect(chargeGap(draftOf(approved, 9_000))).toEqual({
      kind: "over",
      totalCents: 9_000,
      chargedCents: 10_000,
      extra: 1_000,
    })
  })

  it("stays quiet while she fills in the rest, or before the first item", () => {
    expect(chargeGap(draftOf(addRow(approved), 12_000))).toBeNull()
    expect(chargeGap({ ...draftOf(approved), lines: [] })).toBeNull()
    expect(chargeGap(draftOf([CARD]))).toBeNull()
  })
})

describe("“Usar numa venda”", () => {
  const paid = { ...CHARGE, status: "approved" } as const

  it("takes the place of an empty row, and keeps fiado beside it", () => {
    expect(addCharge([UNCHOSEN_ROW], paid)).toHaveLength(1)
    expect(addCharge([{ method: "pix", amount: "" }], paid)).toHaveLength(1)
    const fiado: PaymentRow = {
      method: "fiado",
      amount: "",
      installments: { count: 2, firstDueOn: "2027-01-15" },
    }
    expect(addCharge([fiado], paid)).toMatchObject([
      fiado,
      { charge: { id: "charge-1", status: "approved" } },
    ])
  })

  it("moves an empty sale to the charge's store, and refuses one of another", () => {
    const empty = { ...newSaleDraft(), storeId: "store-janduis" }
    const moved = chargeIntoDraft(empty, paid)
    expect(moved).toMatchObject({ draft: { storeId: "store-natal" } })
    expect(
      chargeIntoDraft({ ...draftOf([CARD]), storeId: "store-janduis" }, paid)
    ).toEqual({
      problem:
        "A venda aberta neste aparelho é de outra loja. Termine ou descarte essa venda antes.",
    })
    if (!("draft" in moved)) throw new Error("expected a draft")
    expect(draftHolds(moved.draft, { id: "charge-1" })).toBe(true)
    // Its store stays, though nothing was read: the charge is from there.
    expect(startSaleIn(moved.draft, "store-janduis").storeId).toBe(
      "store-natal"
    )
  })

  it("waits for a sale that may have been made, or a charge without an answer", () => {
    expect(
      chargeIntoDraft({ ...draftOf([CARD]), uncertain: true }, paid)
    ).toHaveProperty("problem")
    expect(chargeIntoDraft(draftOf(open), paid)).toHaveProperty("problem")
  })
})

describe("a draft saved before InfinitePay", () => {
  it("still parses, with its rows as they were", () => {
    const saved = JSON.stringify({
      idempotencyKey: "old-key",
      storeId: "store-natal",
      lines: draftOf([CARD]).lines,
      discount: { kind: "cents", text: "" },
      payments: [
        { method: "credit_card", amount: "60,00" },
        { method: "pix", amount: "40,00" },
      ],
      customer: null,
      uncertain: false,
    })
    const storage = {
      getItem: (key: string) => (key === saleDraftKey("u1") ? saved : null),
      setItem: () => {},
      removeItem: () => {},
    }

    const draft = loadSaleDraft(storage, "u1")

    expect(draft.idempotencyKey).toBe("old-key")
    expect(saleRequest(draft)).toMatchObject({
      payments: [
        { method: "credit_card", amount_cents: 6000 },
        { method: "pix", amount_cents: 4000 },
      ],
    })
  })
})
