import { SalesScreen } from "@/features/sales/components/sales-screen"
import { RequirePermission, SALES_READERS } from "@/lib/authorization"

// "Vendas": read with sales.create or sales.cancel (the API scopes the list
// to her stores); "Nova venda" needs sales.create.
export default function SalesRoute() {
  return (
    <RequirePermission permission={SALES_READERS}>
      <SalesScreen />
    </RequirePermission>
  )
}
