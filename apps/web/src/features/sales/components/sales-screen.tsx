import { Calendar03Icon, UserMultipleIcon } from "@hugeicons/core-free-icons"
import type { ReactNode } from "react"
import { Link } from "react-router"

import { StoreScope } from "@/components/current-store/store-scope"
import { useStoreScope } from "@/components/current-store/use-store-scope"
import { Page } from "@/components/layouts/page"
import { NavigationList } from "@/components/navigation-list/navigation-list"
import { buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useComingFrom } from "@/hooks/use-way-back"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"
import { useCurrentStore } from "@/lib/current-store"

import { ChargesLink } from "./charges-link"
import { PaymentLinksLink } from "./payment-links-link"
import { SaleList } from "./sale-list"
import { SaleNoStore } from "./sale-no-store"

function NewSaleLink() {
  return (
    <Link
      to={paths.sales.newSale.getHref()}
      className={buttonVariants({ size: "lg" })}
    >
      Nova venda
    </Link>
  )
}

/**
 * "Vendas": the current store's sales, newest first (or "Todas as lojas",
 * every store she reaches), each opening its page; above them "Clientes",
 * "Fiado atrasado" and, for who sells, the payment links still open (when
 * there are some) and "Cobranças sem venda".
 * "Resumo do mês", beside the list's title, for who reads the reports.
 * "Nova venda" (pinned at the bottom on phones) with `sales.create`.
 *
 * @example <SalesScreen />
 */
export function SalesScreen() {
  const user = useUser()
  const canSell = hasPermission(user, PERMISSIONS.salesCreate)
  const readsReports = hasPermission(user, PERMISSIONS.reportsView)
  const { store } = useCurrentStore()
  const scope = useStoreScope()
  const state = useComingFrom("Vendas")
  const page = (content: ReactNode) => (
    <Page title="Vendas" primaryAction={canSell && <NewSaleLink />}>
      {content}
    </Page>
  )
  if (store === null) return page(<SaleNoStore />)
  return page(
    <>
      <NavigationList
        label="Cadastros"
        items={[
          {
            label: "Clientes",
            description: "Quem compra: nome e telefone",
            icon: UserMultipleIcon,
            to: paths.sales.customers.getHref(),
          },
        ]}
      />
      <NavigationList
        label="A receber"
        items={[
          {
            label: "Fiado atrasado",
            description: "Quem tem parcela vencida, e há quantos dias",
            icon: Calendar03Icon,
            to: paths.sales.late.getHref(),
          },
        ]}
      />
      {canSell && <PaymentLinksLink storeId={store.id} />}
      {canSell && <ChargesLink storeId={store.id} />}
      <section aria-labelledby="sales-recent" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="sales-recent" className="text-lg font-medium">
            Vendas recentes
          </h2>
          {readsReports && (
            <Link
              to={paths.reports.month.getHref({ allStores: scope.all })}
              state={state}
              className={buttonVariants({ variant: "link", size: "sm" })}
            >
              Resumo do mês
            </Link>
          )}
        </div>
        <StoreScope all={scope.all} onShowAll={scope.showAll} />
        <SaleList
          filters={{ storeId: scope.storeId }}
          label="Vendas recentes"
          empty={
            canSell
              ? "Nenhuma venda ainda. Toque em “Nova venda” e leia as etiquetas."
              : "Nenhuma venda ainda."
          }
          showStore={scope.all}
        />
      </section>
    </>
  )
}
