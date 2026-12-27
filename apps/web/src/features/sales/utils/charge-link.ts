import { paths } from "@/config/paths"

import type { PaymentMethod } from "./payment-methods"

/**
 * The link that opens InfinitePay's app on a charge (InfiniteTap), with
 * exactly the parameters proven on a real iPhone (2026-12-15). It must be
 * the `href` of a link she taps: iOS may block it opened after an `await`.
 * InfinitePay then opens `result_url`, wherever it likes (Safari, from an
 * installed iPhone app).
 *
 * @example infinitePayLink({ orderRef: "ss-…", method: "credit_card", amountCents: 10_000, installments: 3 }, "https://app.example")
 */
export function infinitePayLink(
  charge: {
    orderRef: string
    method: PaymentMethod
    amountCents: number
    installments: number
  },
  origin: string,
  returnPath: string = paths.sales.chargeReturn.getHref()
): string {
  const params = new URLSearchParams({
    amount: String(charge.amountCents),
    payment_method: charge.method === "debit_card" ? "debit" : "credit",
    installments: String(charge.installments),
    order_id: charge.orderRef,
    result_url: `${origin}${returnPath}`,
    app_client_referrer: "StockShift",
    af_force_deeplink: "true",
  })
  return `infinitepaydash://infinitetap-app?${params.toString()}`
}
