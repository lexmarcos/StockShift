import { useNavigate } from "react-router"

import { paths } from "@/config/paths"
import { useShowToast } from "@/lib/toasts"
import type { OldDebtView } from "@/types/api"
import { formatBrl } from "@/utils/money"

/**
 * After an old debt is recorded: says so and opens the customer's page,
 * where it shows. `allowLeaving` lets the draft's page go without asking.
 *
 * @example const onRecorded = useOldDebtRecorded(allowLeaving)
 */
export function useOldDebtRecorded(allowLeaving: () => void) {
  const notify = useShowToast()
  const navigate = useNavigate()
  return (debt: OldDebtView) => {
    allowLeaving()
    notify({
      tone: "success",
      title: `Dívida antiga registrada: ${formatBrl(debt.amount_cents)}`,
    })
    void navigate(paths.sales.customer.getHref(debt.customer_id), {
      replace: true,
    })
  }
}
