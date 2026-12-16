import { useEffect, useRef, useState } from "react"

import { usePageVisible } from "@/hooks/use-page-visible"
import type { CardCharge } from "@/types/api"

import { useCardCharge } from "../api/get-card-charge"
import { useChargeServices } from "../components/charge-services"

/**
 * True for `forMs` each time the page comes on screen, then false: how
 * long it is worth asking for what another browser is sending right now.
 */
function useJustShown(forMs: number): boolean {
  const visible = usePageVisible()
  const [over, setOver] = useState(false)
  useEffect(() => {
    if (!visible) return undefined
    const timer = setTimeout(() => setOver(true), forMs)
    return () => {
      clearTimeout(timer)
      setOver(false)
    }
  }, [visible, forMs])
  return visible && !over
}

/**
 * An unanswered charge, read when the question shows, each time the page
 * comes back, and every `poll.everyMs` for `poll.forMs` after that: the
 * codes arrive through another browser on an iPhone. They are only shown,
 * never read as approval. `onAnswered` hears of a charge that someone
 * already answered (in another tab, another phone, "Cobranças sem venda").
 * `null` watches nothing.
 *
 * @example const codes = useChargeWatch(charge.id, settle)?.codes
 */
export function useChargeWatch(
  id: string | null,
  onAnswered: (charge: CardCharge) => void
): CardCharge | null {
  const { poll } = useChargeServices()
  const asking = useJustShown(poll.forMs)
  const { data } = useCardCharge(id, { pollMs: asking && poll.everyMs })
  const answered = data && data.status !== "open" ? data : null
  // Told once per answer, not again for each render's new callback.
  const report = useRef(onAnswered)
  useEffect(() => {
    report.current = onAnswered
  })
  useEffect(() => {
    if (answered) report.current(answered)
  }, [answered])
  return data ?? null
}
