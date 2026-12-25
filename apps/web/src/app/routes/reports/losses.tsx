import { writeOffReasonWords } from "@/features/inventory/utils/write-off-reasons"
import { LossesScreen } from "@/features/reports/components/losses-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

// "Perdas"; the reasons are named like in the write-off.
export default function LossesRoute() {
  return (
    <RequirePermission permission={PERMISSIONS.reportsView}>
      <LossesScreen reasonLabel={writeOffReasonWords} />
    </RequirePermission>
  )
}
