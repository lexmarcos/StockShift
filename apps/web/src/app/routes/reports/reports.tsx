import { ReportsIndexScreen } from "@/features/reports/components/reports-index-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

// "Relatórios": what each report answers.
export default function ReportsRoute() {
  return (
    <RequirePermission permission={PERMISSIONS.reportsView}>
      <ReportsIndexScreen />
    </RequirePermission>
  )
}
