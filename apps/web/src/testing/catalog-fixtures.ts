import { screen } from "@testing-library/react"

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
