import { MonthScreen } from "@/features/reports/components/month-screen"
import { paymentMethodLabel } from "@/features/sales/utils/payment-methods"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

// "Resumo do mês"; the payment methods are named like in the sales.
export default function MonthReportRoute() {
  return (
    <RequirePermission permission={PERMISSIONS.reportsView}>
      <MonthScreen methodLabel={paymentMethodLabel} />
    </RequirePermission>
  )
}
