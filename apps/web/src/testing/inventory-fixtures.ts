import { screen, within } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"
import { z } from "zod"

import { saveCurrentStoreId } from "@/lib/current-store"
import { FakeAuthApi } from "@/testing/fake-auth-api"
import { FakeCatalogApi } from "@/testing/fake-catalog-api"
import type { FakeCompanySettingsApi } from "@/testing/fake-company-settings-api"
import { FakeInventoryApi } from "@/testing/fake-inventory-api"
import { addDays } from "@/testing/fake-inventory-rules"
import { renderApp, type Device } from "@/testing/render-app"
import { companyToday } from "@/utils/expiry"

export const ANA_ID = "6f1c2a52-4f3e-4a59-9d8e-1b2c3d4e5f60"
export const ANA_EMAIL = "ana@acme.com"

/** Barcodes with valid check digits, as in the catalog fixtures. */
export const BARCODE = {
  kaiak25: "7891000315507",
  sabonete: "036000291452",
  unknown: "4006381333931",
} as const

export const STORE = { natal: "store-natal", janduis: "store-janduis" } as const

// `costs.view`: the owner sees costs (sellers don't; see `shownCost`).
const STOCK_PERMISSIONS = [
  "stock.manage",
  "stores.manage",
  "catalog.manage",
  "costs.view",
]

/**
 * Ana's company: Natura's Kaiak (25 ml with a barcode, 100 ml without) and
 * a simple Sabonete, two stores (Natal, Janduís). By default she owns the
 * company (reaches both stores) with every inventory permission; `owner:
 * false` makes her a member of `memberOf` only.
 *
 * @example const session = inventorySession({ permissions: [] })
 */
export function inventorySession(
  options: {
    permissions?: string[]
    owner?: boolean
    memberOf?: string[]
    stores?: Array<"Natal" | "Janduís">
  } = {}
) {
  const auth = new FakeAuthApi()
    .withAccount({
      email: ANA_EMAIL,
      password: "senha-forte-123",
      permissions: options.permissions ?? STOCK_PERMISSIONS,
    })
    .loggedInAs(ANA_EMAIL)
  const catalog = new FakeCatalogApi(auth)
    .withBrand("Natura")
    .withProduct({
      id: "p-kaiak",
      name: "Kaiak",
      brand: "Natura",
      variants: [
        {
          id: "v-kaiak-25",
          label: "25 ml",
          price: 6990,
          barcodes: [BARCODE.kaiak25],
        },
        { id: "v-kaiak-100", label: "100 ml", price: 13990 },
      ],
    })
    .withProduct({
      id: "p-sab",
      name: "Sabonete",
      variants: [{ id: "v-sab", price: 990, barcodes: [BARCODE.sabonete] }],
    })
  const inventory = new FakeInventoryApi(auth, catalog).withPerson({
    id: ANA_ID,
    display_name: "Ana Souza",
    email: ANA_EMAIL,
  })
  if (options.owner ?? true) inventory.withOwner(ANA_ID)
  const memberOf = options.memberOf ?? []
  const stores = options.stores ?? ["Natal", "Janduís"]
  if (stores.includes("Natal"))
    inventory.withStore("Natal", {
      id: STORE.natal,
      members: memberOf.includes("Natal") ? [ANA_ID] : [],
    })
  if (stores.includes("Janduís"))
    inventory.withStore("Janduís", {
      id: STORE.janduis,
      members: memberOf.includes("Janduís") ? [ANA_ID] : [],
    })
  return { auth, catalog, inventory }
}

export type InventorySession = ReturnType<typeof inventorySession>

/**
 * Renders the app at `url` with the inventory session.
 * Ana already works in `currentStore` (Natal by default) on this device,
 * as after the store picker; `null` = nothing remembered (the picker shows
 * with two stores). A store the session lacks remembers nothing.
 * `settings`: the company's settings (defaults when absent).
 *
 * @example const app = openInventory("/estoque/entrada", "phone", session, { currentStore: "Janduís" })
 */
export function openInventory(
  url: string,
  device: Device = "phone",
  session: InventorySession = inventorySession(),
  {
    currentStore = "Natal",
    settings,
  }: { currentStore?: string | null; settings?: FakeCompanySettingsApi } = {}
) {
  rememberCurrentStore(session, currentStore)
  return {
    ...renderApp(url, {
      api: session.auth,
      catalog: session.catalog,
      inventory: session.inventory,
      settings,
      device,
    }),
    session,
  }
}

/**
 * Saves `storeName` as Ana's current store on this device (jsdom's
 * localStorage, cleared after each test), as the shell would after she
 * picked it.
 *
 * @example rememberCurrentStore(session, "Janduís")
 */
export function rememberCurrentStore(
  session: InventorySession,
  storeName: string | null
): void {
  const store = session.inventory.store.stores.find((s) => s.name === storeName)
  if (store) saveCurrentStoreId(window.localStorage, ANA_ID, store.id)
}

/** See `preloadCatalogRoutes`: a cold lazy route can outlast the first `findBy*`. */
export async function preloadInventoryRoutes(): Promise<void> {
  await Promise.all([
    import("@/app/routes/inventory/new-entry"),
    import("@/app/routes/inventory/entries"),
    import("@/app/routes/inventory/entry"),
    import("@/app/routes/inventory/unit"),
    import("@/app/routes/inventory/stock-home"),
    import("@/app/routes/inventory/variant-stock"),
    import("@/app/routes/inventory/write-off"),
    import("@/app/routes/inventory/transfers"),
    import("@/app/routes/inventory/new-transfer"),
    import("@/app/routes/inventory/transfer"),
    import("@/app/routes/inventory/counts"),
    import("@/app/routes/inventory/count"),
    import("@/app/routes/account/stores"),
    import("@/components/scanner/scanner-overlay"),
  ])
}

/** A date `days` from the company's today (negative = past), `YYYY-MM-DD`. */
export function dayFromToday(days: number): string {
  return addDays(companyToday(), days)
}

/**
 * Types `code` in the open scanner titled `title` ("Digitar código": jsdom
 * has no camera) and submits it.
 *
 * @example await typeInScanner(user, "Escanear produtos", BARCODE.kaiak25)
 */
export async function typeInScanner(
  user: UserEvent,
  title: string,
  code: string
): Promise<void> {
  const scanner = await screen.findByRole("dialog", { name: title })
  const manual = within(scanner).queryByRole("button", {
    name: "Digitar código",
  })
  if (manual) await user.click(manual)
  await user.type(await within(scanner).findByLabelText("Código"), code)
  await user.click(within(scanner).getByRole("button", { name: "Usar código" }))
}

const keyed = z.object({ idempotency_key: z.string() })

/**
 * The idempotency keys sent to `route`, oldest first.
 *
 * @example sentKeys(inventory, "createEntry") // ["3b24…", "3b24…"]
 */
export function sentKeys(
  inventory: FakeInventoryApi,
  route: "createEntry" | "writeOff" | "createTransfer" | "createCount"
): string[] {
  return inventory
    .requestsTo(route)
    .map((request) => keyed.parse(request.body).idempotency_key)
}
