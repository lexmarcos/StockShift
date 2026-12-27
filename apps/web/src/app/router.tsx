import { useEffect, type ComponentType } from "react"
import { Outlet, createBrowserRouter, type RouteObject } from "react-router"

import { FullScreenLoading } from "@/components/feedback/full-screen-status"
import { paths } from "@/config/paths"
import { useOpenAtTop } from "@/hooks/use-open-at-top"
import { GuestRoute, ProtectedRoute, useMe } from "@/lib/auth"

import { createLazyShell, loadAppShell, type ShellLoader } from "./lazy-shell"
import { RouteError } from "./route-error"

type RouteModule = { default: ComponentType }

/** Route modules export their screen as `default` (CLAUDE.md "Naming"). */
async function lazyRoute(load: () => Promise<RouteModule>) {
  const module = await load()
  return { Component: module.default }
}

export type RouteOptions = { loadShell?: ShellLoader }

/**
 * The app's routes. `loadShell` is injectable so tests can hold or fail
 * the shell chunk.
 *
 * @example createMemoryRouter(createRoutes({ loadShell: () => hold }), …)
 */
export function createRoutes({
  loadShell = loadAppShell,
}: RouteOptions = {}): RouteObject[] {
  const { WithShell, preload } = createLazyShell(loadShell)

  // A visitor who turns out to be signed in (just logged in, or opened
  // /entrar with a session) is about to need the shell: fetch it while the
  // redirect loads the page's own chunk, instead of after.
  function GuestOnly() {
    const { data: me } = useMe()
    useEffect(() => {
      if (me) void preload()
    }, [me])
    return (
      <GuestRoute>
        <Outlet />
      </GuestRoute>
    )
  }

  return [
    {
      Component: Root,
      ErrorBoundary: RouteError,
      // Shown while the first screen's lazy chunk loads.
      HydrateFallback: FullScreenLoading,
      children: [
        {
          Component: GuestOnly,
          children: [
            {
              path: paths.auth.login.path,
              lazy: () => lazyRoute(() => import("./routes/auth/login")),
            },
            {
              path: paths.auth.signup.path,
              lazy: () => lazyRoute(() => import("./routes/auth/signup")),
            },
          ],
        },
        {
          Component: SignedIn,
          children: [
            {
              Component: WithShell,
              children: [
                {
                  path: paths.home.path,
                  lazy: () => lazyRoute(() => import("./routes/app/home")),
                },
                ...catalogRoutes(),
                ...inventoryRoutes(),
                ...salesRoutes(),
                ...reportRoutes(),
                {
                  path: paths.account.root.path,
                  lazy: () =>
                    lazyRoute(() => import("./routes/account/account")),
                },
                {
                  path: paths.account.users.path,
                  lazy: () => lazyRoute(() => import("./routes/account/users")),
                },
                {
                  path: paths.account.roles.path,
                  lazy: () => lazyRoute(() => import("./routes/account/roles")),
                },
                {
                  path: paths.account.settings.path,
                  lazy: () =>
                    lazyRoute(() => import("./routes/account/settings")),
                },
                {
                  path: paths.account.scannerTest.path,
                  lazy: () =>
                    lazyRoute(() => import("./routes/account/scanner-test")),
                },
                {
                  path: paths.account.infinitePayTest.path,
                  lazy: () =>
                    lazyRoute(
                      () => import("./routes/infinitepay-test/test-start")
                    ),
                },
              ],
            },
            // Outside the shell: the forced change must offer no way around
            // it, and the voluntary one is the same focused task with
            // "Cancelar" as its way out (CLAUDE.md "Navigation").
            {
              path: paths.account.password.path,
              lazy: () =>
                lazyRoute(() => import("./routes/account/change-password")),
            },
          ],
        },
        // Public and unguarded: InfinitePay's app opens it in any browser,
        // often one without a session (an iPhone's Safari).
        {
          path: paths.sales.chargeReturn.path,
          lazy: () => lazyRoute(() => import("./routes/sales/charge-return")),
        },
        // Temporary, public for the same reason.
        {
          path: paths.account.infinitePayTestReturn.path,
          lazy: () =>
            lazyRoute(() => import("./routes/infinitepay-test/test-return")),
        },
        {
          path: "*",
          lazy: () => lazyRoute(() => import("./routes/not-found")),
        },
      ],
    },
  ]
}

// "Produtos": each screen its own chunk, fetched on first visit, so the
// catalog adds nothing to the login's or the shell's JS.
function catalogRoutes(): RouteObject[] {
  return [
    {
      path: paths.catalog.products.path,
      lazy: () => lazyRoute(() => import("./routes/catalog/products")),
    },
    {
      path: paths.catalog.newProduct.path,
      lazy: () => lazyRoute(() => import("./routes/catalog/new-product")),
    },
    {
      path: paths.catalog.product.path,
      lazy: () => lazyRoute(() => import("./routes/catalog/product")),
    },
    {
      path: paths.catalog.editProduct.path,
      lazy: () => lazyRoute(() => import("./routes/catalog/edit-product")),
    },
    {
      path: paths.catalog.brands.path,
      lazy: () => lazyRoute(() => import("./routes/catalog/brands")),
    },
    {
      path: paths.catalog.categories.path,
      lazy: () => lazyRoute(() => import("./routes/catalog/categories")),
    },
  ]
}

// "Estoque" and Conta › Lojas: each screen its own chunk, like the catalog.
function inventoryRoutes(): RouteObject[] {
  return [
    {
      path: paths.stock.home.path,
      lazy: () => lazyRoute(() => import("./routes/inventory/stock-home")),
    },
    {
      path: paths.stock.newEntry.path,
      lazy: () => lazyRoute(() => import("./routes/inventory/new-entry")),
    },
    {
      path: paths.stock.newEntryProduct.path,
      lazy: () =>
        lazyRoute(() => import("./routes/inventory/new-entry-product")),
    },
    {
      path: paths.stock.entries.path,
      lazy: () => lazyRoute(() => import("./routes/inventory/entries")),
    },
    {
      path: paths.stock.entry.path,
      lazy: () => lazyRoute(() => import("./routes/inventory/entry")),
    },
    {
      path: paths.stock.unit.path,
      lazy: () => lazyRoute(() => import("./routes/inventory/unit")),
    },
    {
      path: paths.stock.variant.path,
      lazy: () => lazyRoute(() => import("./routes/inventory/variant-stock")),
    },
    {
      path: paths.stock.writeOff.path,
      lazy: () => lazyRoute(() => import("./routes/inventory/write-off")),
    },
    {
      path: paths.stock.transfers.path,
      lazy: () => lazyRoute(() => import("./routes/inventory/transfers")),
    },
    {
      path: paths.stock.newTransfer.path,
      lazy: () => lazyRoute(() => import("./routes/inventory/new-transfer")),
    },
    {
      path: paths.stock.transfer.path,
      lazy: () => lazyRoute(() => import("./routes/inventory/transfer")),
    },
    {
      path: paths.stock.counts.path,
      lazy: () => lazyRoute(() => import("./routes/inventory/counts")),
    },
    {
      path: paths.stock.count.path,
      lazy: () => lazyRoute(() => import("./routes/inventory/count")),
    },
    {
      path: paths.account.stores.path,
      lazy: () => lazyRoute(() => import("./routes/account/stores")),
    },
  ]
}

// "Vendas": each screen its own chunk, like the catalog and the inventory.
function salesRoutes(): RouteObject[] {
  return [
    {
      path: paths.sales.list.path,
      lazy: () => lazyRoute(() => import("./routes/sales/sales")),
    },
    {
      path: paths.sales.newSale.path,
      lazy: () => lazyRoute(() => import("./routes/sales/new-sale")),
    },
    {
      path: paths.sales.sale.path,
      lazy: () => lazyRoute(() => import("./routes/sales/sale")),
    },
    {
      path: paths.sales.late.path,
      lazy: () => lazyRoute(() => import("./routes/sales/late")),
    },
    {
      path: paths.sales.charges.path,
      lazy: () => lazyRoute(() => import("./routes/sales/charges")),
    },
    {
      path: paths.sales.paymentLinks.path,
      lazy: () => lazyRoute(() => import("./routes/sales/payment-links")),
    },
    {
      path: paths.sales.paymentLink.path,
      lazy: () => lazyRoute(() => import("./routes/sales/payment-link")),
    },
    {
      path: paths.sales.customers.path,
      lazy: () => lazyRoute(() => import("./routes/sales/customers")),
    },
    {
      path: paths.sales.newCustomer.path,
      lazy: () => lazyRoute(() => import("./routes/sales/new-customer")),
    },
    {
      path: paths.sales.customer.path,
      lazy: () => lazyRoute(() => import("./routes/sales/customer")),
    },
    {
      path: paths.sales.editCustomer.path,
      lazy: () => lazyRoute(() => import("./routes/sales/edit-customer")),
    },
    {
      path: paths.sales.importCard.path,
      lazy: () => lazyRoute(() => import("./routes/sales/import-card")),
    },
    {
      path: paths.sales.recordOldDebt.path,
      lazy: () => lazyRoute(() => import("./routes/sales/record-old-debt")),
    },
  ]
}

// "Relatórios": each question its own chunk, like the sections.
function reportRoutes(): RouteObject[] {
  return [
    {
      path: paths.reports.index.path,
      lazy: () => lazyRoute(() => import("./routes/reports/reports")),
    },
    {
      path: paths.reports.month.path,
      lazy: () => lazyRoute(() => import("./routes/reports/month")),
    },
    {
      path: paths.reports.ranking.path,
      lazy: () => lazyRoute(() => import("./routes/reports/ranking")),
    },
    {
      path: paths.reports.fiado.path,
      lazy: () => lazyRoute(() => import("./routes/reports/fiado")),
    },
    {
      path: paths.reports.expiring.path,
      lazy: () => lazyRoute(() => import("./routes/reports/expiring")),
    },
    {
      path: paths.reports.runningLow.path,
      lazy: () => lazyRoute(() => import("./routes/reports/running-low")),
    },
    {
      path: paths.reports.stockValue.path,
      lazy: () => lazyRoute(() => import("./routes/reports/stock-value")),
    },
    {
      path: paths.reports.losses.path,
      lazy: () => lazyRoute(() => import("./routes/reports/losses")),
    },
  ]
}

function Root() {
  useOpenAtTop()
  return <Outlet />
}

function SignedIn() {
  return (
    <ProtectedRoute>
      <Outlet />
    </ProtectedRoute>
  )
}

export function createAppRouter() {
  return createBrowserRouter(createRoutes())
}
