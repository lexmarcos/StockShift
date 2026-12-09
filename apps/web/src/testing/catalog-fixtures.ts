import { screen, within as findInside } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"

import { formatBrl } from "@/features/catalog/utils/money"
import { FakeAuthApi } from "@/testing/fake-auth-api"
import { FakeCatalogApi } from "@/testing/fake-catalog-api"
import { renderApp, type Device } from "@/testing/render-app"

export const MANAGER_EMAIL = "ana@acme.com"

/** Barcodes with valid check digits, for fixtures and typing. */
export const GTIN = {
  kaiak: "7891000315507",
  kaiak2: "4006381333931",
  ekos: "036000291452",
  free: "96385074",
} as const

/**
 * Loads the catalog's lazy route modules before a test file's tests run.
 * The router imports them on first visit; on a busy machine that first
 * transform can outlast the first `findBy*` (1 s) — the same reason
 * `renderApp` imports the shell up front. Use in `beforeAll`.
 *
 * @example beforeAll(preloadCatalogRoutes)
 */
export async function preloadCatalogRoutes(): Promise<void> {
  await Promise.all([
    import("@/app/routes/catalog/products"),
    import("@/app/routes/catalog/product"),
    import("@/app/routes/catalog/new-product"),
    import("@/app/routes/catalog/edit-product"),
    import("@/app/routes/catalog/brands"),
    import("@/app/routes/catalog/categories"),
  ])
}

/**
 * Ana, logged in; with `catalog.manage` by default, read-only with `[]`.
 * The catalog starts empty: tests add what they need.
 *
 * @example const { auth, catalog } = catalogSession(); catalog.withBrand("Natura")
 */
export function catalogSession(permissions: string[] = ["catalog.manage"]) {
  const auth = new FakeAuthApi()
    .withAccount({
      email: MANAGER_EMAIL,
      password: "senha-forte-123",
      permissions,
    })
    .loggedInAs(MANAGER_EMAIL)
  const catalog = new FakeCatalogApi(auth)
  return { auth, catalog }
}

/**
 * Renders the app at `url` with the catalog session.
 *
 * @example const app = openCatalog("/produtos/marcas", "phone", session)
 */
export function openCatalog(
  url: string,
  device: Device = "phone",
  session = catalogSession()
) {
  return {
    ...renderApp(url, { api: session.auth, catalog: session.catalog, device }),
    catalog: session.catalog,
  }
}

/**
 * A price as Testing Library reads it: its text matcher compares against
 * the node's text with whitespace (including Intl's no-break space after
 * "R$") collapsed to plain spaces.
 *
 * @example screen.getByText(shownBrl(3990)) // "R$ 39,90"
 */
export function shownBrl(cents: number): string {
  return formatBrl(cents).replace(/\s/g, " ")
}

/**
 * Picks `option` in the `ResponsiveSelect` labelled `label`: the native
 * `<select>` on phones, the shadcn Select's listbox on desktop.
 *
 * @example await pickOption(user, "desktop", "Marca", "Natura")
 */
export async function pickOption(
  user: UserEvent,
  device: Device,
  label: string,
  option: string,
  within: HTMLElement = document.body
): Promise<void> {
  const picker = await findInside(within).findByRole("combobox", {
    name: label,
  })
  if (device === "phone") {
    await user.selectOptions(
      picker,
      findInside(picker).getByRole("option", { name: option })
    )
    return
  }
  await user.click(picker)
  await user.click(await screen.findByRole("option", { name: option }))
}

/**
 * The list row (`li`) showing `name`.
 *
 * @example const row = await rowNamed("Natura")
 */
export async function rowNamed(name: string): Promise<HTMLElement> {
  const text = await screen.findByText(name, { selector: "p" })
  const row = text.closest("li")
  if (!row) throw new Error(`no list row around "${name}"`)
  return row
}
