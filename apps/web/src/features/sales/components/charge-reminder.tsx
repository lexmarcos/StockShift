import { useState } from "react"
import { Link, Navigate, useLocation } from "react-router"

import { buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { deviceStorage } from "@/lib/device-storage"

import { unansweredIndex } from "../utils/charge-rows"
import { savedSaleDraft } from "../utils/sale-draft"

/**
 * A phone may drop the app while InfinitePay's is on screen, and the
 * installed app always reopens on "Início". So a charge without an answer
 * takes her back to its question when the app just opened there, and stays
 * on "Início" as a reminder otherwise. Nothing without one.
 *
 * @example <ChargeReminder userId={user.user_id} />
 */
export function ChargeReminder({ userId }: { userId: string }) {
  const justOpened = useLocation().key === "default"
  const [waiting] = useState(() => {
    const draft = savedSaleDraft(deviceStorage(), userId)
    return draft !== null && unansweredIndex(draft.payments) !== -1
  })
  if (!waiting) return null
  if (justOpened) return <Navigate to={paths.sales.newSale.getHref()} replace />
  return (
    <section
      aria-label="Cobrança no InfinitePay"
      className="flex flex-col gap-3 rounded-2xl border px-4 py-3"
    >
      <p className="text-base font-medium">
        Há uma cobrança no InfinitePay sem resposta na venda aberta.
      </p>
      <Link
        to={paths.sales.newSale.getHref()}
        className={buttonVariants({ size: "lg" })}
      >
        Responder cobrança
      </Link>
    </section>
  )
}
