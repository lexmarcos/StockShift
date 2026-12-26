import { ArrowLeft01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import type { ReactNode } from "react"
import { Link } from "react-router"

import {
  offersStoreSwitch,
  StoreSwitcher,
} from "@/components/current-store/store-switcher"
import { buttonVariants } from "@/components/ui/button"
import { useTabBarViewport } from "@/hooks/use-device-traits"
import { useWayBack, type WayBack } from "@/hooks/use-way-back"
import { useCurrentStoreIfAny } from "@/lib/current-store"
import { cn } from "@/lib/utils"

import { ABOVE_TAB_BAR } from "./tab-bar"

type PageProps = {
  /** The page's `h1`, and its browser tab title unless `tabTitle` is set. */
  title: string
  tabTitle?: string
  /** Under the title; text, or a line with emphasis ("Código 789… · lido 2 vezes"). */
  description?: ReactNode
  /**
   * Link to the page above this one ("Conta" from "Usuários"); a visit that
   * says where it came from goes back there instead (`useWayBack`).
   */
  back?: WayBack
  /**
   * The page's main action. Below `lg` it sticks to the bottom, right above
   * the tab bar (thumb reach); from `lg` it sits next to the title.
   */
  primaryAction?: ReactNode
  children: ReactNode
}

/**
 * Content frame of a signed-in page, inside `AppShell`.
 *
 * @example
 * <Page title="Usuários" back={{ to: "/conta", label: "Conta" }}
 *   primaryAction={<Button>Novo usuário</Button>}>…</Page>
 */
export function Page({
  title,
  tabTitle = title,
  description,
  back,
  primaryAction,
  children,
}: PageProps) {
  const tabBar = useTabBarViewport()
  const switchesStore = offersStoreSwitch(useCurrentStoreIfAny())
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-4 pt-[max(--spacing(6),env(safe-area-inset-top))] md:px-8 lg:pt-12 lg:pb-12">
      <title>{`${tabTitle} · StockShift`}</title>
      <header className="flex flex-col gap-3">
        {tabBar && switchesStore ? (
          // Phones and tablets: the store switch sits up here, beside the
          // way back, far from the bottom-pinned actions and the tab bar.
          <div className="flex flex-wrap items-center justify-between gap-2">
            {back && <BackLink above={back} />}
            <div className="ml-auto">
              <StoreSwitcher placement="header" />
            </div>
          </div>
        ) : (
          back && <BackLink above={back} />
        )}
        <div className="flex items-end justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-2">
            <h1 className="text-3xl font-medium tracking-tight">{title}</h1>
            {description && (
              <p className="text-base text-muted-foreground">{description}</p>
            )}
          </div>
          {!tabBar && primaryAction}
        </div>
      </header>
      <div className="flex flex-col gap-8 motion-safe:animate-in motion-safe:duration-500 motion-safe:ease-fluid motion-safe:fade-in motion-safe:slide-in-from-bottom-2">
        {children}
      </div>
      {tabBar && primaryAction && (
        <div
          className={cn(
            "sticky mt-auto flex flex-col bg-background py-4",
            ABOVE_TAB_BAR
          )}
        >
          {primaryAction}
        </div>
      )}
    </div>
  )
}

function BackLink({ above }: { above: WayBack }) {
  const { to, label, onClick } = useWayBack(above)
  return (
    <Link
      to={to}
      onClick={onClick}
      className={buttonVariants({
        variant: "ghost",
        size: "sm",
        className: "-ml-3 self-start",
      })}
    >
      <HugeiconsIcon
        icon={ArrowLeft01Icon}
        data-icon="inline-start"
        aria-hidden
      />
      {label}
    </Link>
  )
}
