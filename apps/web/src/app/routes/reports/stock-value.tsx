import { StockValueScreen } from "@/features/reports/components/stock-value-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

// "Valor do estoque".
export default function StockValueRoute() {
  return (
    <RequirePermission permission={PERMISSIONS.reportsView}>
      <StockValueScreen />
    </RequirePermission>
  )
}
