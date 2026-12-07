import { AlertCircleIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Alert, AlertTitle } from "@/components/ui/alert"

/**
 * A failure shown in place, next to the button that caused it (wrong
 * credentials, server busy, offline). Icon + text, never color alone.
 *
 * @example {message && <ErrorAlert message={message} />}
 */
export function ErrorAlert({ message }: { message: string }) {
  return (
    <Alert
      variant="destructive"
      className="motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in"
    >
      <HugeiconsIcon icon={AlertCircleIcon} aria-hidden />
      <AlertTitle>{message}</AlertTitle>
    </Alert>
  )
}
