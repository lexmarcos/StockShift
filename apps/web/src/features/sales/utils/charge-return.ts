import type { CardChargeReturnRequest } from "@/types/api"

// What InfinitePay's app adds to our return page's address. The address
// also brings who charged (`user_id`, `access_id`, `handle`, document):
// only the four fields below are read, and nothing here is logged or kept
// on the device. The shapes are the API's (sales-domain `charge_return.rs`),
// which refuses any other field.

const ORDER_REF = /^ss-[2-9a-km-np-z]{19}$/
const NSU = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const AUT = /^[0-9a-z]{1,20}$/i
const CARD_BRAND = /^[0-9a-z _-]{1,30}$/i

export type ChargeReturn = {
  /** Which charge came back, when the address says so. */
  orderRef: string | null
  /** What to send, or null when the codes are missing or malformed. */
  request: CardChargeReturnRequest | null
  /** InfinitePay's app complained: the codes prove even less. */
  warned: boolean
}

/**
 * The return in `search`. It never says whether the charge was approved:
 * InfinitePay doesn't, and the address is unsigned.
 *
 * @example readChargeReturn("?order_id=ss-…&nsu=3e8c…&aut=QDSLRR&handle=loja").request // { order_ref, nsu, aut }
 */
export function readChargeReturn(search: string): ChargeReturn {
  const params = new URLSearchParams(search)
  const field = (name: string, shape: RegExp) => {
    const value = params.get(name)
    return value !== null && shape.test(value) ? value : null
  }
  const orderRef = field("order_id", ORDER_REF)
  const nsu = field("nsu", NSU)
  const aut = field("aut", AUT)
  const brand = field("card_brand", CARD_BRAND)
  const warned = params.has("warning")
  if (orderRef === null || nsu === null || aut === null)
    return { orderRef, request: null, warned }
  const request = { order_ref: orderRef, nsu, aut }
  return {
    orderRef,
    request: brand === null ? request : { ...request, card_brand: brand },
    warned,
  }
}
