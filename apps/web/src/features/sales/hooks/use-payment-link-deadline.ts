import { useQueryClient } from "@tanstack/react-query"
import { useEffect, useState } from "react"

import type { PaymentLink } from "@/types/api"

import { getPaymentLinkQueryOptions } from "../api/get-payment-link"

/**
 * The link as it is now on a page left open: when its deadline passes, it
 * turns expired at once (an expired link is never offered to send) and is
 * read again. Whether it had already expired is the API's to say, not this
 * device's clock's.
 *
 * `now` is the instant the page judges the deadline on.
 *
 * @example const { link, now } = useLinkDeadline(query.data)
 */
export function useLinkDeadline(link: PaymentLink): {
  link: PaymentLink
  now: number
} {
  const queryClient = useQueryClient()
  const [passed, setPassed] = useState(false)
  const [now, setNow] = useState(Date.now)
  const { id, expires_at: deadline } = link
  useEffect(() => {
    const left = Date.parse(deadline) - Date.now()
    if (left <= 0) return undefined
    const timer = setTimeout(() => {
      setPassed(true)
      setNow(Date.now())
      void queryClient.invalidateQueries({
        queryKey: getPaymentLinkQueryOptions(id).queryKey,
      })
    }, left)
    return () => clearTimeout(timer)
  }, [id, deadline, queryClient])
  const expired = passed && link.status === "waiting"
  return { link: expired ? { ...link, expired } : link, now }
}
