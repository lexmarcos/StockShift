import { screen, within } from "@testing-library/react"
import { afterEach, beforeEach, vi } from "vitest"

import type { DeliveryServices } from "@/components/delivery/delivery-services"
import { FakeImagePrinter } from "@/testing/fake-image-printer"
import { FakePdfDelivery } from "@/testing/fake-pdf-delivery"
import { FakeWindowOpener } from "@/testing/fake-window-opener"
import type { Device } from "@/testing/render-app"
import {
  OWNER_PERMISSIONS,
  openSales,
  salesSession,
  type SalesSession,
} from "@/testing/sales-fixtures"
import type { WriteOffReason } from "@/types/api"

/** The day the reports' tests happen: a month under way, with others before. */
export const REPORTS_TODAY = "2026-12-25"

export const REPORT_READERS = {
  owner: [...OWNER_PERMISSIONS, "reports.view"],
  /** Reads the reports, sells and stocks; no costs, so no profit either. */
  managerWithoutCosts: [
    "sales.create",
    "sales.cancel",
    "stock.manage",
    "reports.view",
  ],
  /** Only the reports: no sales, no stock. */
  reportsOnly: ["reports.view"],
}

/**
 * Fixes the day (only `Date`; timers stay real, so queries and typing go on)
 * for every test of the file.
 *
 * @example describe-level or top of the file: onReportsDay()
 */
export function onReportsDay(): void {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date(`${REPORTS_TODAY}T15:00:00Z`),
    })
  })
  afterEach(() => {
    vi.useRealTimers()
  })
}

/** Ana's company with no stock and no sale. */
export function emptyCompany(
  permissions: string[] = REPORT_READERS.owner
): SalesSession {
  return salesSession({ permissions })
}

/** Units of `variantId` in `store`, and their codes. */
export function stocked(
  session: SalesSession,
  stock: Parameters<SalesSession["inventory"]["withStock"]>[0]
): string[] {
  const before = new Set(session.inventory.unitCodes(stock.store))
  session.inventory.withStock(stock)
  return session.inventory
    .unitCodes(stock.store)
    .filter((code) => !before.has(code))
}

/**
 * Ana's company after a few months of sales, on 25/12/2026. Natal, December:
 * 4 sales, R$ 279,70 sold (5 Kaiak 25 ml at R$ 40,00 of cost less one of
 * November, 1 Sabonete), R$ 209,80 received, R$ 114,70 of profit; Maria owes
 * R$ 69,90, 5 days late. Up to 25/11: one sale of R$ 69,90. Janduís: one
 * Kaiak 100 ml, R$ 139,90. Running low in Natal: Kaiak 25 ml (sold 5, 2
 * left). Expiring: 2 Sabonete expired, 3 within 30 days.
 *
 * @example openReport("/relatorios/mes", { session: busyCompany() })
 */
export function busyCompany(
  permissions: string[] = REPORT_READERS.owner
): SalesSession {
  const session = emptyCompany(permissions)
  const kaiak = stocked(session, {
    store: "Natal",
    variantId: "v-kaiak-25",
    quantity: 7,
    costCents: 4000,
  })
  const soap = stocked(session, {
    store: "Natal",
    variantId: "v-sab",
    quantity: 2,
    costCents: 500,
  })
  const [big = ""] = stocked(session, {
    store: "Janduís",
    variantId: "v-kaiak-100",
    quantity: 2,
    costCents: 8000,
  })
  stocked(session, {
    store: "Natal",
    variantId: "v-sab",
    quantity: 2,
    costCents: 500,
    lotCode: "S1",
    expiresOn: "2026-12-20",
  })
  stocked(session, {
    store: "Natal",
    variantId: "v-sab",
    quantity: 3,
    costCents: 500,
    lotCode: "S2",
    expiresOn: "2027-01-14",
  })
  const [k1 = "", k2 = "", k3 = "", k4 = "", k5 = ""] = kaiak
  const [s1 = "", s2 = ""] = soap
  const store = "Natal"
  session.sales
    .withCustomer({ id: "c-maria", name: "Maria Souza", phone: "84999990001" })
    .withSale({
      store,
      codes: [s1],
      day: "2026-10-01",
      payments: [{ method: "cash", amount_cents: 990 }],
    })
    .withSale({ store, codes: [k1], day: "2026-11-03" })
    .withSale({
      store,
      codes: [s2],
      day: "2026-12-05",
      payments: [{ method: "cash", amount_cents: 990 }],
    })
    .withSale({
      store,
      codes: [k2],
      day: "2026-12-08",
      customerId: "c-maria",
      payments: [
        {
          method: "fiado",
          amount_cents: 6990,
          installments: { count: 1, first_due_on: "2026-12-20" },
        },
      ],
    })
    .withSale({
      store,
      codes: [k3, k4],
      day: "2026-12-10",
      discountCents: 980,
      payments: [{ method: "credit_card", amount_cents: 13000 }],
    })
    .withSale({ id: "sale-today", store, codes: [k5], day: REPORTS_TODAY })
    .withSale({ store: "Janduís", codes: [big], day: "2026-12-12" })
  return session
}

/** Someone cancelled the sale on `day`, giving back what it had received. */
export function cancelledOn(
  session: SalesSession,
  saleId: string,
  day: string
): void {
  const sale = session.sales.sales.sales.find((each) => each.id === saleId)
  if (!sale) throw new Error(`no sale ${saleId} in the session`)
  sale.status = "cancelled"
  sale.cancellation = {
    by: { id: "seeder", display_name: "Outra vendedora" },
    at: `${day}T16:00:00Z`,
    reason: null,
    refunds: sale.payments.filter((row) => row.method !== "fiado"),
  }
}

/** Someone wrote the units off on `day`. */
export function writtenOffOn(
  session: SalesSession,
  codes: readonly string[],
  { reason, day }: { reason: WriteOffReason; day: string }
): void {
  const { store } = session.inventory
  for (const code of codes) {
    const unit = store.unitByCode(code)
    unit.status = "written_off"
    store.record(unit, {
      kind: "written_off",
      at: `${day}T16:00:00Z`,
      by: { id: "seeder", display_name: "Outra vendedora" },
      from_store: store.storeRef(unit.storeId),
      to_store: null,
      reference: { kind: "write_off", id: "write-off-seeded" },
      reason,
      note: null,
    })
  }
}

/**
 * Renders the app at a report's address, Ana in Natal; WhatsApp links land
 * in `opener` instead of opening.
 *
 * @example const { user, opener } = openReport("/relatorios/fiado")
 */
export function openReport(
  url: string,
  options: {
    session?: SalesSession
    device?: Device
    currentStore?: string | null
    delivery?: DeliveryServices
  } = {}
) {
  const { session = busyCompany(), device = "phone", currentStore } = options
  return openSales(url, device, session, {
    currentStore: currentStore === undefined ? "Natal" : currentStore,
    delivery: options.delivery,
  })
}

/** A window opener to assert on, with a PDF delivery nobody uses here. */
export function chatServices() {
  const opener = new FakeWindowOpener()
  const printImage = new FakeImagePrinter().print
  return { opener, printImage, pdf: new FakePdfDelivery({ canShare: true }) }
}

/** See `preloadCatalogRoutes`: a cold lazy route can outlast the first `findBy*`. */
export async function preloadReportRoutes(): Promise<void> {
  await Promise.all([
    import("@/app/routes/reports/reports"),
    import("@/app/routes/reports/month"),
    import("@/app/routes/reports/ranking"),
    import("@/app/routes/reports/fiado"),
    import("@/app/routes/reports/expiring"),
    import("@/app/routes/reports/running-low"),
    import("@/app/routes/reports/stock-value"),
    import("@/app/routes/reports/losses"),
    import("@/app/routes/sales/sales"),
    import("@/app/routes/sales/new-sale"),
    import("@/app/routes/sales/customer"),
    import("@/app/routes/inventory/stock-home"),
    import("@/app/routes/inventory/variant-stock"),
    import("@/app/routes/inventory/write-off"),
  ])
}

/** Text as she reads it: Intl's no-break space after "R$" is a space. */
function read(element: Element | null): string {
  return (element?.textContent ?? "").replace(/\s+/g, " ").trim()
}

/**
 * The figure named `label` on the page, with its remark: "Vendido R$ 279,70 4
 * vendas" → "R$ 279,70 4 vendas"; null when it isn't there.
 *
 * @example expect(figure("Vendido")).toBe("R$ 279,70 4 vendas")
 */
export function figure(label: string, inside: ParentNode = document) {
  const name = [...inside.querySelectorAll("dt")].find(
    (term) => read(term) === label
  )
  if (!name?.parentElement) return null
  return [...name.parentElement.querySelectorAll("dd")].map(read).join(" ")
}

/** What each row of `list` says, its lines split by " | ". */
function rowsIn(list: HTMLElement): string[] {
  return within(list)
    .getAllByRole("listitem")
    .map((row) =>
      [...row.querySelectorAll("span")]
        .filter((span) => span.childElementCount === 0)
        .map(read)
        .filter((text) => text !== "")
        .join(" | ")
    )
}

/**
 * What each row of the list named `label` says, in order.
 *
 * @example expect(await rowsOf("Produtos acabando")).toEqual([…])
 */
export async function rowsOf(label: string): Promise<string[]> {
  return rowsIn(await screen.findByRole("list", { name: label }))
}

/**
 * The same for a `NavigationList`, named by the heading above it.
 *
 * @example expect(await linksUnder("Precisa de atenção")).toEqual([…])
 */
export async function linksUnder(heading: string): Promise<string[]> {
  const title = await screen.findByRole("heading", { name: heading })
  const section = title.closest("section")
  if (!section) throw new Error(`"${heading}" heads no section`)
  return rowsIn(within(section).getByRole("list"))
}
