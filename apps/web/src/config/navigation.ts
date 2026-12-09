import {
  Home09Icon,
  PackageIcon,
  UserCircleIcon,
  WarehouseIcon,
} from "@hugeicons/core-free-icons"
import type { IconSvgElement } from "@hugeicons/react"

import { paths } from "@/config/paths"
import type { PermissionCode } from "@/lib/authorization"

// The app's sections: the bottom tab bar (below `lg`) and the sidebar (from
// `lg`) both render this list, so a new section is one entry here
// (CLAUDE.md "Navigation"). Only the sections people use all day belong
// here; administration lives under "Conta".

export type NavSection = {
  /** One pt-BR word: "Estoque", "Vendas". */
  label: string
  icon: IconSvgElement
  /** Where the tab leads; also the root of the pages it stays selected on. */
  path: string
  /** Hidden (never disabled) for people without it. */
  permission?: PermissionCode
  /**
   * Only for people who reach at least one store (or may create one,
   * `stores.manage`): a seller in Janduís sees Estoque, someone with no
   * store has nothing there.
   */
  needsStore?: boolean
}

export const NAV_SECTIONS: readonly NavSection[] = [
  { label: "Início", icon: Home09Icon, path: paths.home.path },
  {
    label: "Estoque",
    icon: WarehouseIcon,
    path: paths.stock.home.path,
    needsStore: true,
  },
  // Everyone signed in reads the catalog; writing needs catalog.manage.
  { label: "Produtos", icon: PackageIcon, path: paths.catalog.products.path },
  { label: "Conta", icon: UserCircleIcon, path: paths.account.root.path },
]

/**
 * The sections someone with `permissions` sees, in order; `reachesStore`
 * says whether they reach a store (or may create one).
 *
 * @example visibleSections(NAV_SECTIONS, user.permissions, true)
 */
export function visibleSections(
  sections: readonly NavSection[],
  permissions: readonly string[],
  reachesStore = false
): NavSection[] {
  return sections.filter(
    (section) =>
      (section.permission === undefined ||
        permissions.includes(section.permission)) &&
      (!section.needsStore || reachesStore)
  )
}

/**
 * Whether `pathname` is inside `section`: its own page or one below it
 * ("/conta/usuarios" is in "Conta"). Home only matches itself.
 *
 * @example isInSection({ path: "/conta", … }, "/conta/papeis") // true
 */
export function isInSection(section: NavSection, pathname: string): boolean {
  if (section.path === "/") return pathname === "/"
  return pathname === section.path || pathname.startsWith(`${section.path}/`)
}
