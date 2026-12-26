import { ArrowRight01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { Link } from "react-router"

export type NavigationItem = {
  label: string
  /** One line under the label saying what's there. */
  description?: string
  /** Something there waits for her: the description reads louder. */
  attention?: boolean
  icon: IconSvgElement
  to: string
  /** Router state for the page it opens (`useComingFrom`). */
  state?: unknown
}

/**
 * A group of links to the pages below this one, as full-width rows (the
 * whole row is the target, at least 56px tall).
 *
 * @example <NavigationList label="Administração" items={[{ label: "Usuários", icon, to: "/conta/usuarios" }]} />
 */
export function NavigationList({
  label,
  items,
}: {
  label: string
  items: readonly NavigationItem[]
}) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-medium text-muted-foreground">{label}</h2>
      <ul className="flex flex-col overflow-hidden rounded-2xl border">
        {items.map((item) => (
          <li key={item.to} className="border-b last:border-b-0">
            <NavigationRow item={item} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function NavigationRow({ item }: { item: NavigationItem }) {
  return (
    <Link
      to={item.to}
      state={item.state}
      className="flex min-h-14 items-center gap-3 px-4 py-3 transition-colors duration-200 ease-fluid outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset active:bg-muted motion-reduce:transition-none"
    >
      <HugeiconsIcon
        icon={item.icon}
        className="size-5 shrink-0 text-muted-foreground"
        aria-hidden
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-base font-medium">{item.label}</span>
        {item.description && (
          <span
            className={
              item.attention
                ? "text-sm font-medium"
                : "text-sm text-muted-foreground"
            }
          >
            {item.description}
          </span>
        )}
      </span>
      <HugeiconsIcon
        icon={ArrowRight01Icon}
        className="size-4 shrink-0 text-muted-foreground"
        aria-hidden
      />
    </Link>
  )
}
