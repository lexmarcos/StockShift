import { describe, expect, it } from "vitest"

import { readChargeReturn } from "./charge-return"

const REF = "ss-k7k7k7k7k7k7k7k7k7k"
const NSU = "3e8c3b1e-6d4b-43fd-98e7-0f16e6584b5a"
const full = `?order_id=${REF}&nsu=${NSU}&aut=QDSLRR&card_brand=visa`

/** What would be sent for a return with this brand in its address. */
const brand = (text: string) =>
  readChargeReturn(`?order_id=${REF}&nsu=${NSU}&aut=A1&card_brand=${text}`)
    .request

describe("readChargeReturn", () => {
  it("takes the four fields and nothing of who charged", () => {
    expect(
      readChargeReturn(
        `${full}&user_id=1&access_id=2&handle=loja&merchant_document=3`
      )
    ).toEqual({
      orderRef: REF,
      request: {
        order_ref: REF,
        nsu: NSU,
        aut: "QDSLRR",
        card_brand: "visa",
      },
      warned: false,
    })
  })

  it("reads a brand with a space and drops a malformed one", () => {
    expect(brand("american+express")).toHaveProperty(
      "card_brand",
      "american express"
    )
    for (const bad of ["", "a".repeat(31), "%3Cb%3E"])
      expect(brand(bad)).toEqual({ order_ref: REF, nsu: NSU, aut: "A1" })
  })

  it.each([
    ["", null],
    [`?order_id=${REF}`, REF],
    [`?order_id=${REF}&nsu=123&aut=QDSLRR`, REF],
    [`?order_id=${REF}&nsu=${NSU}&aut=`, REF],
    [`?order_id=${REF}&nsu=${NSU}&aut=${"A".repeat(21)}`, REF],
    [`?order_id=${REF.toUpperCase()}&nsu=${NSU}&aut=QDSLRR`, null],
    [`?order_id=teste-credito-mxpeav3d&nsu=${NSU}&aut=QDSLRR`, null],
  ])("sends nothing for %s", (search, orderRef) => {
    expect(readChargeReturn(search)).toEqual({
      orderRef,
      request: null,
      warned: false,
    })
  })

  it("notes a warning beside the codes", () => {
    expect(readChargeReturn(`${full}&warning=x`)).toMatchObject({
      warned: true,
      request: { aut: "QDSLRR" },
    })
  })
})
