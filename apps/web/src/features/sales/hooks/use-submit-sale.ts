import { useNavigate } from "react-router"

import { paths } from "@/config/paths"
import { outcomeUnknown } from "@/lib/outcome-unknown"
import { useShowToast } from "@/lib/toasts"
import { companyToday } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"
import { randomUuid } from "@/utils/random-uuid"

import { useCreateSale } from "../api/create-sale"
import { getUnitForSale } from "../api/get-unit-for-sale"
import { aboutCharge } from "../utils/describe-charge-error"
import { serverTotal } from "../utils/describe-sales-error"
import type { SaleDraft } from "../utils/sale-draft"
import { saleRequest } from "../utils/sale-request"
import { refreshCharges } from "./use-charge-step"
import type { ChangeSaleDraft } from "./use-sale-draft"

/**
 * Reads each line's price again after the server's total disagreed with
 * the screen's (a store price changed since the scan).
 */
async function refreshPrices(draft: SaleDraft, change: ChangeSaleDraft) {
  const store = draft.storeId
  if (store === null) return
  const units = await Promise.all(
    draft.lines.map((line) =>
      getUnitForSale(line.code, store).catch(() => null)
    )
  )
  change((current) => ({
    ...current,
    lines: current.lines.map((line) => {
      const fresh = units.find((unit) => unit?.code === line.code)
      return fresh ? { ...line, priceCents: fresh.price_cents } : line
    }),
  }))
}

/**
 * "Finalizar venda": sends the draft with its own idempotency key. On
 * success forgets the draft and opens the sale; with an unknown outcome
 * marks the draft `uncertain` and keeps the key and the day for the retry
 * (tomorrow's "Tentar de novo" is still a sale of today); a 4xx
 * recorded nothing, so the next send gets a new key (a changed price
 * refreshes the lines; a refused card charge, its row).
 *
 * @example const { submit, mutation } = useSubmitSale({ draft, change, finish })
 */
export function useSubmitSale(options: {
  draft: SaleDraft
  change: ChangeSaleDraft
  finish: () => void
}) {
  const navigate = useNavigate()
  const notify = useShowToast()
  const create = useCreateSale()
  const submit = () => {
    const { draft, change } = options
    const request = saleRequest(draft)
    if (typeof request === "string") return
    const sentOn = draft.soldOn ?? companyToday()
    create.mutate(request, {
      onSuccess: (sale) => {
        options.finish()
        notify({
          tone: "success",
          title: `Venda finalizada: ${formatBrl(sale.total_cents)}`,
        })
        void navigate(paths.sales.sale.getHref(sale.id), { replace: true })
      },
      onError: (failure) => {
        const uncertain = outcomeUnknown(failure)
        change((d) => ({
          ...d,
          uncertain,
          soldOn: uncertain ? sentOn : d.soldOn,
          idempotencyKey: uncertain ? d.idempotencyKey : randomUuid(),
        }))
        if (serverTotal(failure) !== null) void refreshPrices(draft, change)
        if (aboutCharge(failure)) void refreshCharges({ draft, change })
      },
    })
  }
  return { submit, mutation: create }
}
