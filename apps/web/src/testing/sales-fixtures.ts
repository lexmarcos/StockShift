import { screen, within } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"
import { z } from "zod"

import type { DeliveryServices } from "@/components/delivery/delivery-services"
import type { ChargeServices } from "@/features/sales/components/charge-services"
import type { FakeCompanySettingsApi } from "@/testing/fake-company-settings-api"
import { FakeSalesApi } from "@/testing/fake-sales-api"
import {
  inventorySession,
  rememberCurrentStore,
} from "@/testing/inventory-fixtures"
import { renderApp, type Device } from "@/testing/render-app"

/** The owner's: she sells, cancels, sees costs and stocks the stores. */
export const OWNER_PERMISSIONS = [
  "sales.create",
  "sales.cancel",
  "costs.view",
  "stock.manage",
  "stores.manage",
  "catalog.manage",
]

/** A default seller's: sells and registers customers, no cancelling, no costs. */
export const SELLER_PERMISSIONS = ["sales.create"]

/**
 * Ana's company (see `inventorySession`: Kaiak 25 ml R$ 69,90 and 100 ml
 * R$ 139,90, Sabonete R$ 9,90, stores Natal and Janduís) with a sales API.
 * By default she owns it with every permission; `seller: true` makes her a
 * seller in Natal only (no cancelling, no costs).
 *
 * @example const session = salesSession({ seller: true })
 */
export function salesSession(
  options: { seller?: boolean; permissions?: string[] } = {}
) {
  const seller = options.seller ?? false
  const session = inventorySession({
    permissions:
      options.permissions ?? (seller ? SELLER_PERMISSIONS : OWNER_PERMISSIONS),
    owner: !seller,
    memberOf: seller ? ["Natal"] : [],
  })
  const sales = new FakeSalesApi(session.auth, session.inventory)
  return { ...session, sales }
}

export type SalesSession = ReturnType<typeof salesSession>

/**
 * Renders the app at `url` with the sales session, Ana working in
 * `currentStore` (Natal by default) on this device; `delivery` replaces the
 * receipts' share sheet and window opener, `charging` the phone and the
 * polling of InfinitePay's charges (`testing/charge-fixtures.ts`).
 *
 * @example const app = openSales("/vendas/nova", "phone", session)
 */
export function openSales(
  url: string,
  device: Device = "phone",
  session: SalesSession = salesSession(),
  {
    currentStore = "Natal",
    delivery,
    charging,
    settings,
  }: {
    currentStore?: string | null
    delivery?: DeliveryServices
    charging?: ChargeServices
    settings?: FakeCompanySettingsApi
  } = {}
) {
  rememberCurrentStore(session, currentStore)
  return {
    ...renderApp(url, {
      api: session.auth,
      catalog: session.catalog,
      inventory: session.inventory,
      sales: session.sales,
      device,
      delivery,
      charging,
      settings,
    }),
    session,
  }
}

/** See `preloadCatalogRoutes`: a cold lazy route can outlast the first `findBy*`. */
export async function preloadSalesRoutes(): Promise<void> {
  await Promise.all([
    import("@/app/routes/sales/sales"),
    import("@/app/routes/sales/new-sale"),
    import("@/app/routes/sales/sale"),
    import("@/app/routes/sales/customers"),
    import("@/app/routes/sales/new-customer"),
    import("@/app/routes/sales/customer"),
    import("@/app/routes/sales/edit-customer"),
    import("@/app/routes/sales/late"),
    import("@/app/routes/sales/import-card"),
    import("@/app/routes/sales/record-old-debt"),
    import("@/app/routes/sales/charges"),
    import("@/app/routes/sales/payment-links"),
    import("@/app/routes/sales/payment-link"),
    import("@/components/scanner/scanner-overlay"),
  ])
}

/**
 * The receipt PDF's lazy chunks (page builder, jsPDF), loaded ahead of the
 * tests that press "Recibo em PDF" (see `preloadLabelChunks`).
 *
 * @example beforeAll(preloadReceiptChunks)
 */
export async function preloadReceiptChunks(): Promise<void> {
  await Promise.all([
    import("@/features/sales/utils/receipt-pages"),
    import("@/lib/label-pdf"),
  ])
}

/**
 * Picks how a payment of "Nova venda" is made, on its buttons (inside
 * `row` when the payment is split).
 *
 * @example await choosePayment(app.user, "Pix")
 */
export async function choosePayment(
  user: UserEvent,
  method: string,
  row: HTMLElement = document.body
): Promise<void> {
  await user.click(await within(row).findByRole("radio", { name: method }))
}

/** The total and how it is paid, beside the main button of "Nova venda". */
export function saleSummary(): HTMLElement {
  return screen.getByRole("button", { name: /^Total:.*Ver pagamento$/ })
}

const keyed = z.object({ idempotency_key: z.string() })

/**
 * The idempotency keys sent to `POST /sales`, oldest first.
 *
 * @example saleKeys(sales) // ["3b24…", "3b24…"]
 */
export function saleKeys(sales: FakeSalesApi): string[] {
  return sales
    .requestsTo("createSale")
    .map((request) => keyed.parse(request.body).idempotency_key)
}

/**
 * A pattern for text with prices where a matcher gets no function
 * (accessible descriptions): any whitespace matches any other.
 *
 * @example expect(button).toHaveAccessibleDescription(spacedPattern(`Falta ${shownBrl(1000)}.`))
 */
export function spacedPattern(text: string): RegExp {
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return new RegExp(`^${escaped.replace(/\s+/g, "\\s+")}$`)
}

/**
 * An accessible-name matcher for text with prices: names keep Intl's
 * no-break space after "R$", which `shownBrl` writes as a plain space.
 *
 * @example screen.getByRole("heading", { name: spaced(`Venda de ${shownBrl(7980)}`) })
 */
export function spaced(text: string): (name: string) => boolean {
  return (name) => name.replace(/\s/g, " ") === text
}
