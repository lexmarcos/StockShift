import { RunningLowScreen } from "@/features/reports/components/running-low-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

// "Acabando".
export default function RunningLowRoute() {
  return (
    <RequirePermission permission={PERMISSIONS.reportsView}>
      <RunningLowScreen />
    </RequirePermission>
  )
}
