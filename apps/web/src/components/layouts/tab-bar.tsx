import { HugeiconsIcon } from "@hugeicons/react"
import { Link } from "react-router"

import { isInSection, type NavSection } from "@/config/navigation"
import { cn } from "@/lib/utils"

/** Height of the bar above the safe area; content clears it (`TAB_BAR_CLEARANCE`). */
const TAB_BAR_HEIGHT = "h-16"

/** Bottom padding that keeps page content (and its pinned actions) above the bar. */
export const TAB_BAR_CLEARANCE =
  "pb-[calc(--spacing(16)+env(safe-area-inset-bottom))]"

/** Where bottom-pinned page actions stick: right on top of the bar. */
export const ABOVE_TAB_BAR =
  "bottom-[calc(--spacing(16)+env(safe-area-inset-bottom))]"

type TabBarProps = { sections: readonly NavSection[]; pathname: string }

/**
 * Phone and tablet navigation (below `lg`): icon + one-word label per
 * section, pinned to the bottom above the home indicator. The selected tab
 * has a tinted pill behind its icon and a heavier label, not just another color.
 *
 * @example <TabBar sections={visibleSections(NAV_SECTIONS, perms)} pathname={pathname} />
 */
export function TabBar({ sections, pathname }: TabBarProps) {
  return (
    <nav
      aria-label="Seções"
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-background pb-[env(safe-area-inset-bottom)]"
    >
      <ul className={cn("mx-auto flex max-w-md", TAB_BAR_HEIGHT)}>
        {sections.map((section) => (
          <li key={section.path} className="flex flex-1">
            <TabLink
              section={section}
              selected={isInSection(section, pathname)}
            />
          </li>
        ))}
      </ul>
    </nav>
  )
}

function TabLink({
  section,
  selected,
}: {
  section: NavSection
  selected: boolean
}) {
  return (
    <Link
      to={section.path}
      aria-current={selected ? "page" : undefined}
      className={cn(
        "group/tab flex flex-1 flex-col items-center justify-center gap-1 text-xs outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset",
        selected
          ? "font-semibold text-selected-foreground"
          : "text-muted-foreground"
      )}
    >
      <span
        className={cn(
          "flex h-8 w-14 items-center justify-center rounded-full transition-colors duration-200 ease-fluid motion-reduce:transition-none",
          selected ? "bg-selected" : "group-active/tab:bg-muted"
        )}
      >
        <HugeiconsIcon
          icon={section.icon}
          className="size-5"
          strokeWidth={selected ? 2 : 1.5}
          aria-hidden
        />
      </span>
      {section.label}
    </Link>
  )
}
