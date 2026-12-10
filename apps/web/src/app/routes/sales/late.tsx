import { LateScreen } from "@/features/sales/components/late-screen"
import { RequirePermission, SALES_READERS } from "@/lib/authorization"

// Who is late on fiado: read with either sales permission (the API limits
// it to her stores).
export default function LateRoute() {
  return (
    <RequirePermission permission={SALES_READERS}>
      <LateScreen />
    </RequirePermission>
  )
}
