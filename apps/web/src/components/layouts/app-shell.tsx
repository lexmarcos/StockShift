import type { ReactNode } from "react"
import { useLocation } from "react-router"

import { CurrentStoreGate } from "@/components/current-store/current-store-gate"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { NAV_SECTIONS, visibleSections } from "@/config/navigation"
import { useTabBarViewport } from "@/hooks/use-device-traits"
import { useUser } from "@/lib/auth"
import { cn } from "@/lib/utils"

import { AppSidebar } from "./app-sidebar"
import { TAB_BAR_CLEARANCE, TabBar } from "./tab-bar"
import { useReachesStore } from "./use-reaches-store"

/**
 * Frame of every signed-in section: bottom tab bar below `lg`, sidebar from
 * `lg`, both from `NAV_SECTIONS` filtered by the user's permissions (and,
 * for "Estoque", whether they reach a store). The
 * page stays in the same place in the tree when the viewport crosses `lg`
 * (a tablet rotating), so it keeps its state. Nothing shows before her
 * current store is known (`CurrentStoreGate`: with two or more stores she
 * picks one first); keyed by user, so the next person on this device
 * starts from their own choice.
 *
 * @example <AppShell><Outlet /></AppShell>
 */
export function AppShell({ children }: { children: ReactNode }) {
  const user = useUser()
  return (
    <CurrentStoreGate key={user.user_id} userId={user.user_id}>
      <ShellFrame>{children}</ShellFrame>
    </CurrentStoreGate>
  )
}

function ShellFrame({ children }: { children: ReactNode }) {
  const user = useUser()
  const tabBar = useTabBarViewport()
  const { pathname } = useLocation()
  const reachesStore = useReachesStore(user)
  const sections = visibleSections(NAV_SECTIONS, user.permissions, reachesStore)
  return (
    <SidebarProvider>
      {!tabBar && (
        <AppSidebar sections={sections} pathname={pathname} user={user} />
      )}
      <SidebarInset className={cn(tabBar && TAB_BAR_CLEARANCE)}>
        {children}
      </SidebarInset>
      {tabBar && <TabBar sections={sections} pathname={pathname} />}
    </SidebarProvider>
  )
}
