import { ExpiringScreen } from "@/features/reports/components/expiring-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

// "Vencendo".
export default function ExpiringRoute() {
  return (
    <RequirePermission permission={PERMISSIONS.reportsView}>
      <ExpiringScreen />
    </RequirePermission>
  )
}
