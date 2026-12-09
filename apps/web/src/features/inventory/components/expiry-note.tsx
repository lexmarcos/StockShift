import { Alert02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { cn } from "@/lib/utils"

import { classifyExpiry, expiryText } from "../utils/expiry"

/**
 * A lot's expiry in words; an expired one also gets an icon and the
 * destructive color (never color alone), one expiring within 60 days the
 * regular text weight of a warning.
 *
 * @example <ExpiryNote expiresOn="2026-12-21" today={today} />
 */
export function ExpiryNote({
  expiresOn,
  today,
  className,
}: {
  expiresOn: string | null | undefined
  today: string
  className?: string
}) {
  const text = expiryText(expiresOn, today)
  if (text === null) return null
  const state = classifyExpiry(expiresOn, today).kind
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-sm",
        state === "expired" && "font-medium text-destructive",
        state === "soon" && "font-medium",
        state === "later" && "text-muted-foreground",
        className
      )}
    >
      {state === "expired" && (
        <HugeiconsIcon icon={Alert02Icon} className="size-4" aria-hidden />
      )}
      {text}
    </span>
  )
}
