import { useCallback, useRef, useState } from "react"

import { announceSaved, useSavedElsewhere } from "@/hooks/use-saved-draft"
import { useUser } from "@/lib/auth"
import { deviceStorage } from "@/lib/device-storage"

import {
  forgetWaitingPayment,
  savedWaitingPayment,
  saveWaitingPayment,
  type WaitingPayment,
} from "../utils/waiting-payment"

/**
 * The customer's payment that has no answer yet (`utils/waiting-payment.ts`),
 * or null. `keep` it before the request goes out; `settle(key)` once its
 * answer came, even after this screen is gone. `onSettledElsewhere`: an
 * answer another screen (or tab) was waiting for settled it.
 *
 * @example const { waiting, keep, settle } = useWaitingPayment(customer.id)
 */
export function useWaitingPayment(
  customerId: string,
  onSettledElsewhere?: () => void
) {
  const { user_id: userId } = useUser()
  const [storage] = useState(deviceStorage)
  const read = () => savedWaitingPayment(storage, userId, customerId)
  const [waiting, setWaiting] = useState(read)
  const latest = useRef(waiting)
  /** False when the device doesn't keep it: then only this screen knows. */
  const onDevice = useRef(true)
  const show = useCallback((next: WaitingPayment | null) => {
    latest.current = next
    setWaiting(next)
  }, [])
  const keep = (payment: WaitingPayment) => {
    saveWaitingPayment(storage, userId, payment)
    onDevice.current = read() !== null
    show(payment)
    announceSaved()
  }
  const settle = useCallback(
    (key: string) => {
      const now =
        savedWaitingPayment(storage, userId, customerId) ?? latest.current
      if (now?.idempotency_key !== key) return
      forgetWaitingPayment(storage, userId, customerId)
      show(null)
      announceSaved()
    },
    [storage, userId, customerId, show]
  )
  useSavedElsewhere(() => {
    if (!onDevice.current) return
    const saved = read()
    const before = latest.current
    if (saved?.idempotency_key === before?.idempotency_key) return
    show(saved)
    if (saved === null) onSettledElsewhere?.()
  })
  return { waiting, keep, settle }
}
