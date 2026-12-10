import { HugeiconsIcon } from "@hugeicons/react"
import { Link } from "react-router"

import { StockShiftLogo } from "@/components/brand/stockshift-logo"
import { StoreSwitcher } from "@/components/current-store/store-switcher"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import { isInSection, type NavSection } from "@/config/navigation"
import type { MeResponse } from "@/types/api"

type AppSidebarProps = {
  sections: readonly NavSection[]
  pathname: string
  user: Pick<MeResponse, "company_name" | "display_name">
}

/**
 * Desktop navigation (from `lg`): the same sections as the tab bar, with the
 * company and the current store ("Loja", switchable with two or more) on
 * top and who is logged in at the bottom.
 *
 * @example <AppSidebar sections={sections} pathname={pathname} user={user} />
 */
export function AppSidebar({ sections, pathname, user }: AppSidebarProps) {
  return (
    <Sidebar
      collapsible="none"
      className="sticky top-0 h-svh border-r border-sidebar-border"
    >
      <SidebarHeader className="gap-3 px-4 pt-6 pb-4">
        <StockShiftLogo />
        <p className="truncate text-sm text-sidebar-foreground">
          {user.company_name}
        </p>
        <StoreSwitcher placement="sidebar" />
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <nav aria-label="Seções">
            <SidebarMenu className="gap-1">
              {sections.map((section) => (
                <SidebarItem
                  key={section.path}
                  section={section}
                  selected={isInSection(section, pathname)}
                />
              ))}
            </SidebarMenu>
          </nav>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="px-4 pb-6">
        <p className="truncate text-sm text-sidebar-foreground">
          {user.display_name}
        </p>
      </SidebarFooter>
    </Sidebar>
  )
}

function SidebarItem({
  section,
  selected,
}: {
  section: NavSection
  selected: boolean
}) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={selected}
        className="h-9 pointer-coarse:min-h-11"
        render={
          <Link
            to={section.path}
            aria-current={selected ? "page" : undefined}
          />
        }
      >
        <HugeiconsIcon
          icon={section.icon}
          strokeWidth={selected ? 2 : 1.5}
          aria-hidden
        />
        <span>{section.label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}
