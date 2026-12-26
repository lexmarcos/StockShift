import { expiredWriteOffState } from "@/features/inventory/utils/expired-write-off"
import { ExpiringScreen } from "@/features/reports/components/expiring-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

// "Vencendo"; its button opens the inventory's write-off ready for them.
export default function ExpiringRoute() {
  return (
    <RequirePermission permission={PERMISSIONS.reportsView}>
      <ExpiringScreen writeOffState={expiredWriteOffState} />
    </RequirePermission>
  )
}
