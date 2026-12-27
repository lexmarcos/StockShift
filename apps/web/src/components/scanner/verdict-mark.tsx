import { Cancel01Icon, Tick02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { cn } from "cn"

import type { ReadVerdict } from "./read-verdict"

// Told apart without color: a filled circle with a check, an outlined
// square with an X.
const LOOK: Record<ReadVerdict, string> = {
  accepted: "rounded-full bg-primary text-primary-foreground",
  refused:
    "rounded-lg bg-background text-destructive ring-2 ring-destructive ring-inset",
}

const ICON = { accepted: Tick02Icon, refused: Cancel01Icon }

/**
 * The sign of a read's verdict, over the camera (`className` sizes it) and
 * beside its words in `ScanTally`. Never the only sign: the words say it.
 *
 * @example <VerdictMark verdict="refused" className="size-6" />
 */
export function VerdictMark(props: {
  verdict: ReadVerdict
  className?: string
}) {
  const { verdict } = props
  return (
    <span
      data-slot="verdict-mark"
      data-verdict={verdict}
      className={cn(
        "inline-flex shrink-0 items-center justify-center",
        LOOK[verdict],
        props.className
      )}
    >
      <HugeiconsIcon
        icon={ICON[verdict]}
        className="size-2/3"
        strokeWidth={2.5}
        aria-hidden
      />
    </span>
  )
}
