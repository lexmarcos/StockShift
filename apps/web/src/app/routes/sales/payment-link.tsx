import { useParams } from "react-router"

import { PaymentLinkScreen } from "@/features/sales/components/payment-link-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

// One payment link: read and answered with sales.create.
export default function PaymentLinkRoute() {
  const { linkId = "" } = useParams()
  return (
    <RequirePermission permission={PERMISSIONS.salesCreate}>
      <PaymentLinkScreen linkId={linkId} />
    </RequirePermission>
  )
}
