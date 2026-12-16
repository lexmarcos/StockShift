import { PaymentLinksScreen } from "@/features/sales/components/payment-links-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

// Payment links: everything on them needs sales.create, reads included (the
// API scopes them to her stores).
export default function PaymentLinksRoute() {
  return (
    <RequirePermission permission={PERMISSIONS.salesCreate}>
      <PaymentLinksScreen />
    </RequirePermission>
  )
}
