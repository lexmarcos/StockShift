import { render } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { RouterProvider, createMemoryRouter } from "react-router"

import { AppProvider } from "@/app/provider"
import { createRoutes, type RouteOptions } from "@/app/router"
import {
  DeliveryServicesProvider,
  type DeliveryServices,
} from "@/components/delivery/delivery-services"
import { AppShell } from "@/components/layouts/app-shell"
import {
  ChargeServicesProvider,
  type ChargeServices,
} from "@/features/sales/components/charge-services"
import {
  COARSE_POINTER_QUERY,
  COMPACT_VIEWPORT_QUERY,
  TAB_BAR_VIEWPORT_QUERY,
} from "@/hooks/use-device-traits"
import { createQueryClient } from "@/lib/react-query"
import { createToasts } from "@/lib/toasts"
import type { FakeAccessApi } from "@/testing/fake-access-api"
import { FakeAuthApi } from "@/testing/fake-auth-api"
import type { FakeCatalogApi } from "@/testing/fake-catalog-api"
import { FakeCompanySettingsApi } from "@/testing/fake-company-settings-api"
import { FakeInventoryApi } from "@/testing/fake-inventory-api"
import { FakeMediaQueries } from "@/testing/fake-media-queries"
import { FakeSalesApi } from "@/testing/fake-sales-api"
import { testServer } from "@/testing/test-server"

export type Device = "phone" | "desktop"

/** Phone = touch + narrow viewport; desktop = mouse + wide viewport. */
export function installDevice(device: Device): FakeMediaQueries {
  const phone = device === "phone"
  return FakeMediaQueries.install({
    [COARSE_POINTER_QUERY]: phone,
    [COMPACT_VIEWPORT_QUERY]: phone,
    [TAB_BAR_VIEWPORT_QUERY]: phone,
  })
}

// Production fetches the shell chunk on demand; tests import it up front, so
// its module transform happens while the test file loads instead of eating
// into the first shell screen's `findBy*` timeout on a busy machine.
// `app-shell-loading.test.tsx` covers the lazy path.
const loadShellAlreadyImported = () => Promise.resolve({ default: AppShell })

/** The device services a test replaces; the browser's where it doesn't. */
function FakeServices(props: {
  delivery?: DeliveryServices
  charging?: ChargeServices
  children: ReactNode
}) {
  const { delivery, charging } = props
  const charged = charging ? (
    <ChargeServicesProvider services={charging}>
      {props.children}
    </ChargeServicesProvider>
  ) : (
    props.children
  )
  return delivery ? (
    <DeliveryServicesProvider services={delivery}>
      {charged}
    </DeliveryServicesProvider>
  ) : (
    charged
  )
}

/**
 * Renders the real app (routes, guards, providers) at `url` against a fake
 * API (`access` adds user and role management, `catalog` the catalog,
 * `inventory` stores and stock — an empty one by default, so screens that
 * ask for stores get "none"; `sales` sales and customers on that stock,
 * empty by default; `settings` the company settings, the defaults on the
 * same session unless given; `loadShell` replaces the signed-in shell's chunk
 * loader; `delivery` the PDF share sheet and window opener receipts use,
 * e.g. `FakePdfDelivery` and `FakeWindowOpener`; `charging` the phone and
 * the polling a charge in InfinitePay's app uses: without it jsdom is no
 * phone, so nothing offers InfinitePay), on a fresh query client.
 *
 * @example const { user, router } = renderApp("/entrar", { api: new FakeAuthApi() })
 */
export function renderApp(
  url: string,
  options: {
    api?: FakeAuthApi
    access?: FakeAccessApi
    catalog?: FakeCatalogApi
    inventory?: FakeInventoryApi
    sales?: FakeSalesApi
    settings?: FakeCompanySettingsApi
    device?: Device
    loadShell?: RouteOptions["loadShell"]
    delivery?: DeliveryServices
    charging?: ChargeServices
  } = {}
) {
  const api = options.api ?? new FakeAuthApi()
  const media = installDevice(options.device ?? "phone")
  const inventory =
    options.inventory ?? new FakeInventoryApi(api, options.catalog)
  const sales = options.sales ?? new FakeSalesApi(api, inventory)
  const settings = options.settings ?? new FakeCompanySettingsApi(api)
  testServer.use(
    ...api.handlers(),
    ...settings.handlers(),
    ...(options.access?.handlers() ?? []),
    ...(options.catalog?.handlers() ?? []),
    ...inventory.handlers(),
    ...sales.handlers()
  )
  const queryClient = createQueryClient({ queries: { retry: false } })
  const loadShell = options.loadShell ?? loadShellAlreadyImported
  const router = createMemoryRouter(createRoutes({ loadShell }), {
    initialEntries: [url],
  })
  const user = userEvent.setup()
  const services = { delivery: options.delivery, charging: options.charging }
  render(
    <AppProvider queryClient={queryClient} toastManager={createToasts()}>
      <FakeServices {...services}>
        <RouterProvider router={router} />
      </FakeServices>
    </AppProvider>
  )
  return {
    api,
    router,
    user,
    queryClient,
    media,
    inventory,
    sales,
    settings,
  }
}
