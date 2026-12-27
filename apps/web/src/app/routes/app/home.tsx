import {
  PackageReceiveIcon,
  ShoppingBag01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { Link } from "react-router"

import { Page } from "@/components/layouts/page"
import { useReachesStore } from "@/components/layouts/use-reaches-store"
import { buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { START_SCANNING_STATE } from "@/features/inventory/utils/entry-scan-state"
import { HomeSummary } from "@/features/reports/components/home-summary"
import { ChargeReminder } from "@/features/sales/components/charge-reminder"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"
import { useCurrentStore } from "@/lib/current-store"
import { cn } from "@/lib/utils"

type HomeAction = {
  label: string
  to: string
  icon: IconSvgElement
  state?: unknown
}

/**
 * The day's two jobs, by permission: "Dar entrada" (stock.manage, for who
 * reaches a store, like the Estoque section) and "Nova venda" (sales.create
 * in the current store). Selling is the accent; with one action, it is.
 */
function useHomeActions(): HomeAction[] {
  const user = useUser()
  const { store } = useCurrentStore()
  const reachesStore = useReachesStore(user)
  const actions: HomeAction[] = []
  if (hasPermission(user, PERMISSIONS.stockManage) && reachesStore)
    actions.push({
      label: "Dar entrada",
      to: paths.stock.newEntry.getHref(),
      icon: PackageReceiveIcon,
      state: START_SCANNING_STATE,
    })
  if (hasPermission(user, PERMISSIONS.salesCreate) && store !== null)
    actions.push({
      label: "Nova venda",
      to: paths.sales.newSale.getHref(),
      icon: ShoppingBag01Icon,
    })
  return actions
}

/** Big buttons, the last one (closest to the thumb's side) the primary. */
function HomeActions({ actions }: { actions: readonly HomeAction[] }) {
  return (
    <div className={cn("grid gap-2", actions.length > 1 && "grid-cols-2")}>
      {actions.map((action, index) => (
        <Link
          key={action.to}
          to={action.to}
          state={action.state}
          className={buttonVariants({
            size: "lg",
            variant: index === actions.length - 1 ? "default" : "outline",
          })}
        >
          <HugeiconsIcon
            icon={action.icon}
            data-icon="inline-start"
            aria-hidden
          />
          {action.label}
        </Link>
      ))}
    </div>
  )
}

// "Início": whose company this is, how the current store is doing (for who
// reads the reports) and the day's two jobs, at the bottom on phones (the
// account and its administration live under "Conta"). Card money without
// a sale comes first: the installed app reopens here. The buttons are the
// page's own: they work while the summary loads and when it fails.
export default function HomeRoute() {
  const user = useUser()
  const { store } = useCurrentStore()
  const actions = useHomeActions()
  return (
    <Page
      title={user.company_name}
      tabTitle="Início"
      description={`Você entrou como ${user.display_name} (${user.email}).`}
      primaryAction={actions.length > 0 && <HomeActions actions={actions} />}
    >
      {hasPermission(user, PERMISSIONS.salesCreate) && (
        <ChargeReminder
          key={store?.id}
          userId={user.user_id}
          storeId={store?.id ?? null}
        />
      )}
      {hasPermission(user, PERMISSIONS.reportsView) && store !== null && (
        <HomeSummary store={store} />
      )}
    </Page>
  )
}
