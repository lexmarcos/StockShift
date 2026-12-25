import {
  Home09Icon,
  PackageIcon,
  ShoppingBag01Icon,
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
  /** Roots of pages it also stays selected on, outside its own path. */
  alsoAt?: readonly string[]
  /**
   * Hidden (never disabled) for people without it; a list = any one of
   * them ("Vendas": selling or cancelling).
   */
  permission?: PermissionCode | readonly PermissionCode[]
  /**
   * Only for people who reach at least one store (or may create one,
   * `stores.manage`): a seller in Janduís sees Estoque, someone with no
   * store has nothing there.
   */
  needsStore?: boolean
}

export const NAV_SECTIONS: readonly NavSection[] = [
  // Relatórios has no tab of its own (the bar is full): "Início" shows its
  // summary and leads there, so it stays selected on the reports.
  {
    label: "Início",
    icon: Home09Icon,
    path: paths.home.path,
    alsoAt: [paths.reports.index.path],
  },
  // Sales happen in a store: someone with no store has nothing to sell.
  {
    label: "Vendas",
    icon: ShoppingBag01Icon,
    path: paths.sales.list.path,
    // The API's AnyOf: either sales permission reads sales (a value import of
    // SALES_READERS would make a cycle through the shell's Page).
    permission: ["sales.create", "sales.cancel"] satisfies PermissionCode[],
    needsStore: true,
  },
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
      holdsSectionPermission(section, permissions) &&
      (!section.needsStore || reachesStore)
  )
}

function holdsSectionPermission(
  section: NavSection,
  permissions: readonly string[]
): boolean {
  const { permission } = section
  if (permission === undefined) return true
  if (typeof permission === "string") return permissions.includes(permission)
  return permission.some((code) => permissions.includes(code))
}

/**
 * Whether `pathname` is inside `section`: its own page or one below it
 * ("/conta/usuarios" is in "Conta"), or in one of its `alsoAt`. Home's own
 * path only matches itself.
 *
 * @example isInSection({ path: "/conta", … }, "/conta/papeis") // true
 */
export function isInSection(section: NavSection, pathname: string): boolean {
  if (section.alsoAt?.some((root) => isAtOrBelow(root, pathname))) return true
  if (section.path === "/") return pathname === "/"
  return isAtOrBelow(section.path, pathname)
}

function isAtOrBelow(root: string, pathname: string): boolean {
  return pathname === root || pathname.startsWith(`${root}/`)
}
