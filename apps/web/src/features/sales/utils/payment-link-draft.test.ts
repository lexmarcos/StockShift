import { afterEach, describe, expect, it } from "vitest"
import { ZodError } from "zod"

import {
  ApiError,
  NetworkError,
  UnexpectedResponseError,
} from "@/lib/api-client"

import type { RowChargeStatus } from "./charge-state"
import {
  afterLinkFailure,
  askingLink,
  awaitsLink,
  linkMayExist,
  linkProblem,
  linkRequest,
} from "./payment-link-draft"
import {
  loadSaleDraft,
  newSaleDraft,
  saleDraftKey,
  saveSaleDraft,
  type SaleDraft,
} from "./sale-draft"

const KEY = "key-1"

function draft(change: Partial<SaleDraft> = {}): SaleDraft {
  return {
    ...newSaleDraft(() => KEY),
    storeId: "store-natal",
    lines: [
      {
        code: "7K3QX9M",
        variant: {
          id: "v-1",
          label: "25 ml",
          product: { id: "p-1", name: "Kaiak", brand: null },
        },
        lot: { id: "lot-1", code: null, expires_on: null },
        priceCents: 6990,
        photoUrl: null,
      },
    ],
    ...change,
  }
}

function charged(status: RowChargeStatus): SaleDraft {
  return draft({
    payments: [
      {
        method: "credit_card",
        amount: "69,90",
        charge: {
          key: "c",
          amountCents: 6990,
          installments: 1,
          id: "charge-1",
          orderRef: "ss-2222222222222222222",
          opened: true,
          status,
          saleId: null,
        },
      },
    ],
  })
}

const newKey = () => "key-2"
const api = (status: number, detail = "no") =>
  new ApiError(status, detail, null)
const plain = (text: string | null) => text?.replace(/\s/g, " ") ?? null

describe("linkRequest", () => {
  it("sends codes, discount and customer, never a price nor the payment rows", () => {
    const request = linkRequest(
      draft({
        discount: { kind: "percent", text: "10" },
        customer: { id: "c-1", name: "Maria" },
        payments: [
          { method: "cash", amount: "1,00" },
          { method: "pix", amount: "" },
        ],
      })
    )
    expect(request).toEqual({
      store_id: "store-natal",
      idempotency_key: KEY,
      unit_codes: ["7K3QX9M"],
      customer_id: "c-1",
      discount: { percent: 10 },
      note: null,
    })
  })
})

describe("linkProblem", () => {
  it("ignores payment rows she typed, even ones that don't add up", () => {
    const rows = draft({
      payments: [
        { method: "cash", amount: "1,00" },
        {
          method: "fiado",
          amount: "",
          installments: { count: 1, firstDueOn: "" },
        },
      ],
    })
    expect(linkProblem(rows)).toBeNull()
  })

  it.each(["open", "approved"] as const)(
    "refuses while the app's charge is %s",
    (status) => {
      expect(linkProblem(charged(status))).toMatch(
        /^Esta venda já tem uma cobrança no app do InfinitePay\./
      )
    }
  )

  it.each(["declined", "refunded", "used"] as const)(
    "goes on when the app's charge is %s: no money is there",
    (status) => {
      expect(linkProblem(charged(status))).toBeNull()
    }
  )

  it("says what stops the sale, and the least InfinitePay charges", () => {
    expect(linkProblem(newSaleDraft())).toBe("Escolha a loja da venda.")
    expect(linkProblem(draft({ lines: [] }))).toBe(
      "Leia a etiqueta de cada item vendido."
    )
    expect(
      linkProblem(draft({ discount: { kind: "cents", text: "80,00" } }))
    ).not.toBeNull()
    const cents = (text: string) =>
      plain(linkProblem(draft({ discount: { kind: "cents", text } })))
    expect(cents("68,91")).toBe("O InfinitePay só cobra a partir de R$ 1,00.")
    expect(cents("68,90")).toBeNull()
    expect(cents("69,90")).toBe("O InfinitePay só cobra a partir de R$ 1,00.")
  })
})

describe("the draft around a link request", () => {
  afterEach(() => window.localStorage.clear())

  it("stays on the same key while the link may exist", () => {
    for (const error of [
      new NetworkError("/payment-links", null),
      new TypeError("something broke reading the answer"),
      api(500),
      api(503, "busy"),
      new UnexpectedResponseError("/payment-links", new ZodError([])),
    ]) {
      const after = afterLinkFailure(askingLink(draft()), error, false, newKey)
      expect(awaitsLink(after)).toBe(true)
      expect(after.idempotencyKey).toBe(KEY)
    }
  })

  it("is free again, with a new key, after a definite answer", () => {
    for (const error of [
      api(409),
      api(422),
      api(404),
      api(401),
      api(503, "payment links are not configured"),
    ]) {
      const after = afterLinkFailure(askingLink(draft()), error, false, newKey)
      expect(after).toEqual({ ...draft(), idempotencyKey: "key-2" })
      expect("sent" in after).toBe(false)
    }
  })

  it("isn't freed by a retry refused before the key was looked for", () => {
    for (const status of [401, 403, 429])
      expect(linkMayExist(api(status), true)).toBe(true)
    for (const status of [404, 409, 422])
      expect(linkMayExist(api(status), true)).toBe(false)
  })

  it("survives a reload, and a draft saved before links still loads", () => {
    const { localStorage } = window
    saveSaleDraft(localStorage, "ana", askingLink(draft()))
    expect(awaitsLink(loadSaleDraft(localStorage, "ana"))).toBe(true)

    localStorage.setItem(saleDraftKey("bia"), JSON.stringify(draft()))
    const old = loadSaleDraft(localStorage, "bia")
    expect(old).toEqual(draft())
    expect(awaitsLink(old)).toBe(false)
    const uncertainSale = { ...draft(), uncertain: true }
    localStorage.setItem(saleDraftKey("bia"), JSON.stringify(uncertainSale))
    expect(awaitsLink(loadSaleDraft(localStorage, "bia"))).toBe(false)
  })
})
